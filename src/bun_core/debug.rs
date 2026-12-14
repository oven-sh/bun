//! `SourceLocation`/`SymbolInfo` and the frame-pointer stack unwinder
//! (`MemoryAccessor`, `StackIterator`).
//! Lives in `bun_core` (libc/std/bun_alloc only) so the crash
//! handler, `StoredTrace`, and `btjs` can all share one implementation.

#[derive(Clone)]
pub struct SourceLocation {
    pub file_name: Box<[u8]>,
    pub line: u32,
    pub column: u32,
}

pub struct SymbolInfo {
    pub name: Box<[u8]>,
    pub compile_unit_name: Box<[u8]>,
    pub source_location: Option<SourceLocation>,
}

// ──────────────────────────────────────────────────────────────────────
// Frame-pointer stack unwinder. Capture had
// briefly been routed through libc `backtrace()` / `RtlCaptureStackBackTrace`,
// which are CFI/unwind-table based — but release builds strip the unwind tables
// (`-fno-asynchronous-unwind-tables` + `--no-eh-frame-hdr`) and the POSIX
// signal handler runs on an `SA_ONSTACK` altstack, so those APIs captured only
// the handler's own frames (or nothing). Frame pointers are force-enabled
// (`-Cforce-frame-pointers=yes`, `-fno-omit-frame-pointer`), so FP walking is
// the correct mechanism. Lives in `bun_core` (libc/std/bun_alloc only) so the
// crash handler, `StoredTrace`, and `btjs` can all share one implementation.
// ──────────────────────────────────────────────────────────────────────
/// Reads the frame-pointer register directly.
#[inline(always)]
pub fn frame_address() -> usize {
    #[cfg(target_arch = "x86_64")]
    {
        let fp: usize;
        // SAFETY: reading rbp is side-effect-free.
        unsafe {
            core::arch::asm!("mov {}, rbp", out(reg) fp, options(nomem, nostack, preserves_flags))
        };
        fp
    }
    #[cfg(target_arch = "aarch64")]
    {
        let fp: usize;
        // SAFETY: reading x29 (fp) is side-effect-free.
        unsafe {
            core::arch::asm!("mov {}, x29", out(reg) fp, options(nomem, nostack, preserves_flags))
        };
        fp
    }
    #[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
    {
        // Approximate with a stack local's addr on arches
        // without an asm! mapping yet. fp-walk will fail its alignment sanity
        // check and terminate cleanly.
        let probe = 0u8;
        core::ptr::from_ref::<u8>(&probe) as usize
    }
}

/// Reads memory from any address of the current process, tolerating unmapped
/// or corrupt pages so a damaged stack can't fault the walker itself.
struct MemoryAccessor {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    mem: core::ffi::c_int, // -1 = uninit, -2 = unavailable, else /proc/<pid>/mem fd
}

impl MemoryAccessor {
    const INIT: Self = Self {
        #[cfg(any(target_os = "linux", target_os = "android"))]
        mem: -1,
    };

    /// `None` if it cannot be asked.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn read_through_kernel(&mut self, address: usize, buf: &mut [u8]) -> Option<bool> {
        loop {
            match self.mem {
                -2 => return None,
                -1 => {
                    // Not cached: after fork() a stale pid would target the wrong process.
                    let pid = crate::ffi::getpid();
                    let local = libc::iovec {
                        iov_base: buf.as_mut_ptr().cast(),
                        iov_len: buf.len(),
                    };
                    let remote = libc::iovec {
                        iov_base: address as *mut core::ffi::c_void,
                        iov_len: buf.len(),
                    };
                    // SAFETY: iovecs point to valid memory for their stated lengths.
                    let bytes_read = unsafe {
                        libc::process_vm_readv(pid, &raw const local, 1, &raw const remote, 1, 0)
                    };
                    if bytes_read >= 0 {
                        return Some(bytes_read as usize == buf.len());
                    }
                    match crate::ffi::errno() {
                        libc::EFAULT => return Some(false),
                        // EPERM (containers), ENOMEM, ENOSYS (qemu) → fall through to /proc/pid/mem
                        _ => {}
                    }
                    let mut path_buf = [0u8; 32];
                    let path = {
                        use std::io::Write as _;
                        let mut cur = std::io::Cursor::new(&mut path_buf[..]);
                        let _ = write!(cur, "/proc/{}/mem\0", pid);
                        let n = cur.position() as usize;
                        &path_buf[..n]
                    };
                    // SAFETY: path is NUL-terminated.
                    let fd = unsafe {
                        libc::open(path.as_ptr().cast(), libc::O_RDONLY | libc::O_CLOEXEC)
                    };
                    self.mem = if fd < 0 { -2 } else { fd };
                }
                fd => {
                    // SAFETY: fd is a valid open file descriptor; buf is writable.
                    let n = unsafe {
                        libc::pread(
                            fd,
                            buf.as_mut_ptr().cast(),
                            buf.len(),
                            address as libc::off_t,
                        )
                    };
                    return Some(n >= 0 && n as usize == buf.len());
                }
            }
        }
    }

    fn read(&mut self, address: usize, buf: &mut [u8]) -> bool {
        #[cfg(any(target_os = "linux", target_os = "android"))]
        if let Some(is_read) = self.read_through_kernel(address, buf) {
            return is_read;
        }
        if !is_valid_memory(address) {
            return false;
        }
        // SAFETY: is_valid_memory just confirmed the page at `address` is mapped.
        unsafe {
            core::ptr::copy_nonoverlapping(address as *const u8, buf.as_mut_ptr(), buf.len());
        }
        true
    }

    fn load_usize(&mut self, address: usize) -> Option<usize> {
        let mut result = [0u8; core::mem::size_of::<usize>()];
        if self.read(address, &mut result) {
            Some(usize::from_ne_bytes(result))
        } else {
            None
        }
    }
}

impl Drop for MemoryAccessor {
    fn drop(&mut self) {
        #[cfg(any(target_os = "linux", target_os = "android"))]
        if self.mem >= 0 {
            // SAFETY: self.mem is a valid fd we opened.
            unsafe { libc::close(self.mem) };
        }
    }
}

fn is_valid_memory(address: usize) -> bool {
    let page_size = bun_alloc::page_size();
    let aligned_address = address & !(page_size - 1);
    if aligned_address == 0 {
        return false;
    }
    #[cfg(windows)]
    {
        use bun_windows_sys::kernel32::{
            MEM_COMMIT, MEMORY_BASIC_INFORMATION, PAGE_EXECUTE_READ, PAGE_EXECUTE_READWRITE,
            PAGE_EXECUTE_WRITECOPY, PAGE_GUARD, PAGE_NOACCESS, PAGE_READONLY, PAGE_READWRITE,
            PAGE_WRITECOPY, VirtualQuery,
        };
        // SAFETY: MEMORY_BASIC_INFORMATION is a plain Win32 POD; all-zeros is
        // a valid representation.
        let mut mbi: MEMORY_BASIC_INFORMATION = unsafe { crate::ffi::zeroed_unchecked() };
        // SAFETY: `mbi` is a valid out-param of the size we pass; VirtualQuery
        // only inspects the address-space mapping at `aligned_address`.
        let rc = unsafe {
            VirtualQuery(
                core::ptr::without_provenance(aligned_address),
                &raw mut mbi,
                core::mem::size_of::<MEMORY_BASIC_INFORMATION>(),
            )
        };
        // "Not MEM_FREE" is not enough to make a read safe: MEM_RESERVE has no
        // backing, and MEM_COMMIT pages can be PAGE_NOACCESS or PAGE_GUARD (the
        // stack guard page after EXCEPTION_STACK_OVERFLOW is exactly this).
        const READABLE: u32 = PAGE_READONLY
            | PAGE_READWRITE
            | PAGE_WRITECOPY
            | PAGE_EXECUTE_READ
            | PAGE_EXECUTE_READWRITE
            | PAGE_EXECUTE_WRITECOPY;
        rc != 0
            && mbi.State == MEM_COMMIT
            && mbi.Protect & (PAGE_NOACCESS | PAGE_GUARD) == 0
            && mbi.Protect & READABLE != 0
    }
    #[cfg(not(windows))]
    {
        // SAFETY: msync only inspects the mapping; aligned_address is page-aligned.
        let rc = unsafe {
            libc::msync(
                aligned_address as *mut core::ffi::c_void,
                page_size,
                libc::MS_ASYNC,
            )
        };
        if rc != 0 {
            return crate::ffi::errno() != libc::ENOMEM;
        }
        true
    }
}

#[derive(Clone, Copy)]
enum FrameShape {
    Record,
    /// Nothing but the return address is on the stack.
    Empty,
    Sized(usize),
}

/// How the frame of ahead-of-time compiled code that a return address runs in is found.
#[derive(Clone, Copy)]
pub struct CompiledFrame {
    shape: FrameShape,
    /// Between the return address and what the caller had on the stack.
    bytes_above_return_address: usize,
    /// In code that the compiled functions share. The rest holds at the return addresses in it and nowhere else.
    is_in_stub: bool,
}

impl CompiledFrame {
    /// What `Bun__AOT__frameAtReturnAddress` answers.
    pub fn decode(bits: i64) -> Option<CompiledFrame> {
        if bits < 0 {
            return None;
        }
        let bits = bits as usize;
        Some(CompiledFrame {
            shape: if bits & 1 != 0 {
                FrameShape::Record
            } else if bits & 2 != 0 {
                FrameShape::Empty
            } else {
                FrameShape::Sized(bits >> 16)
            },
            bytes_above_return_address: if bits & 4 != 0 { 32 } else { 0 },
            is_in_stub: bits & 8 != 0,
        })
    }
}

static COMPILED_FRAME_AT_RETURN_ADDRESS: std::sync::OnceLock<fn(usize) -> Option<CompiledFrame>> =
    std::sync::OnceLock::new();

pub fn set_compiled_frame_at_return_address(lookup: fn(usize) -> Option<CompiledFrame>) {
    let _ = COMPILED_FRAME_AT_RETURN_ADDRESS.set(lookup);
}

fn compiled_frame_at_return_address(return_address: usize) -> Option<CompiledFrame> {
    COMPILED_FRAME_AT_RETURN_ADDRESS
        .get()
        .and_then(|lookup| lookup(return_address))
}

/// The registers of the caller of a frame of compiled code, given those in the frame: (pc, sp, fp).
fn caller_of_compiled_frame(
    frame: CompiledFrame,
    sp: usize,
    fp: usize,
    mut load: impl FnMut(usize) -> Option<usize>,
) -> Option<(usize, usize, usize)> {
    const WORD: usize = core::mem::size_of::<usize>();
    let place_of_record = match frame.shape {
        FrameShape::Record => fp,
        FrameShape::Empty => sp.checked_sub(WORD)?,
        FrameShape::Sized(size) => sp.checked_add(size)?,
    };
    if place_of_record % WORD != 0 || place_of_record.checked_add(WORD)? < sp {
        return None;
    }
    let caller_fp = match frame.shape {
        FrameShape::Record => load(place_of_record)?,
        FrameShape::Empty | FrameShape::Sized(_) => fp,
    };
    let caller_pc = strip_return_address_signature(load(place_of_record.checked_add(WORD)?)?);
    let caller_sp = place_of_record.checked_add(2 * WORD + frame.bytes_above_return_address)?;
    Some((caller_pc, caller_sp, caller_fp))
}

/// The registers of the caller of a stub that faulted, given those at the fault: (pc, sp, fp). No table says how much a stub has
/// on the stack between two of its calls. Its caller came by a near call into the stubs, and the lowest word on the stack that
/// returns from such a call is its return address.
#[cfg(target_arch = "x86_64")]
fn caller_of_faulting_stub(
    sp: usize,
    fp: usize,
    mut load: impl FnMut(usize) -> Option<usize>,
) -> Option<(usize, usize, usize)> {
    const WORD: usize = core::mem::size_of::<usize>();
    const WORDS_SEARCHED: usize = 64;
    const OPCODE_OF_NEAR_CALL: u8 = 0xe8;
    if !sp.is_multiple_of(WORD) {
        return None;
    }
    for place in (0..WORDS_SEARCHED).map(|index| sp.wrapping_add(index * WORD)) {
        let word = load(place)?;
        if compiled_frame_at_return_address(word).is_none() {
            continue;
        }
        let [_, _, _, opcode, displacement @ ..] = load(word - WORD)?.to_le_bytes();
        let target = word.wrapping_add_signed(i32::from_le_bytes(displacement) as isize);
        if opcode != OPCODE_OF_NEAR_CALL
            || !compiled_frame_at_return_address(target).is_some_and(|frame| frame.is_in_stub)
        {
            continue;
        }
        let caller_fp = if fp.checked_add(WORD) == Some(place) {
            load(fp)?
        } else {
            fp
        };
        return Some((word, place + WORD, caller_fp));
    }
    None
}

static HOLDS_COMPILED_CODE: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);

/// For whoever takes up a compiled program.
pub fn note_compiled_code() {
    HOLDS_COMPILED_CODE.store(true, core::sync::atomic::Ordering::Relaxed);
}

/// Whether a call instruction ends at `address`.
#[cfg(target_arch = "x86_64")]
fn is_behind_call(address: usize, mut load: impl FnMut(usize) -> Option<usize>) -> bool {
    const OPCODE_OF_NEAR_CALL: u8 = 0xe8;
    const OPCODE_OF_GROUP_5: u8 = 0xff;
    let Some(bytes) = load(address - core::mem::size_of::<usize>()).map(usize::to_le_bytes) else {
        return false;
    };
    let calls_through =
        |length: usize| bytes[8 - length] == OPCODE_OF_GROUP_5 && bytes[9 - length] >> 3 & 7 == 2;
    bytes[3] == OPCODE_OF_NEAR_CALL || [2, 3, 4, 6, 7].into_iter().any(calls_through)
}

/// No address makes it fault.
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
pub struct DistrustedMemory(MemoryAccessor);

#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
impl DistrustedMemory {
    pub const INIT: Self = Self(MemoryAccessor::INIT);

    pub fn read<'a>(&mut self, address: usize, into: &'a mut [u8]) -> Option<&'a [u8]> {
        self.0.read_through_kernel(address, into)?.then_some(into)
    }

    pub fn word(&mut self, address: usize) -> Option<usize> {
        let mut bytes = [0; 8];
        self.read(address, &mut bytes)?;
        Some(usize::from_le_bytes(bytes))
    }

    pub fn is_behind_call(&mut self, address: usize) -> bool {
        address >= 8 && is_behind_call(address, |address| self.word(address))
    }
}

/// Among so many bytes of the stack. `is_wanted` gets the words below it too.
#[cfg(all(unix, target_arch = "x86_64"))]
pub fn lowest_return_address(
    sp: usize,
    bytes: usize,
    is_wanted: &dyn Fn(usize, &[usize]) -> bool,
) -> Option<usize> {
    const BYTES_OF_WORD: usize = core::mem::size_of::<usize>();
    let (mut memory, sp) = (MemoryAccessor::INIT, sp & !(BYTES_OF_WORD - 1));
    for count in 0..bytes / BYTES_OF_WORD {
        let word = memory.load_usize(sp.wrapping_add(count * BYTES_OF_WORD))?;
        // SAFETY: they are aligned, have just been read, and belong to this thread.
        let below = unsafe { core::slice::from_raw_parts(sp as *const usize, count) };
        if is_wanted(word, below) && is_behind_call(word, |address| memory.load_usize(address)) {
            return Some(word);
        }
    }
    None
}

/// Of the call that ends at `address`, unless that has been in a register. Jumps through memory are followed.
#[cfg(target_arch = "x86_64")]
pub fn target_of_call(address: usize) -> Option<usize> {
    let mut memory = MemoryAccessor::INIT;
    let call = memory.load_usize(address - 8)?.to_le_bytes();
    let mut aligned = |at: usize| at.is_multiple_of(8).then(|| memory.load_usize(at))?;
    let at = |end: usize, distance| end.wrapping_add_signed(i32::from_le_bytes(distance) as isize);
    let mut target = match call {
        [_, _, 0xff, 0x15, distance @ ..] => aligned(at(address, distance))?,
        [_, _, _, 0xe8, distance @ ..] => at(address, distance),
        _ => return None,
    };
    for _ in 0..2 {
        if let Some([0xff, 0x25, distance @ .., _, _]) = aligned(target).map(usize::to_le_bytes) {
            target = aligned(at(target + 6, distance))?;
        }
    }
    Some(target)
}

#[cfg(target_arch = "aarch64")]
pub fn target_of_call(address: usize) -> Option<usize> {
    const BLR_X16: u32 = 0xd63f_0200;
    const BR_X16: u32 = 0xd61f_0200;
    const BR_X17: u32 = 0xd61f_0220;
    let load = |at: usize| { MemoryAccessor::INIT }.load_usize(at);
    let instruction = |at: usize| load(at & !7).map(|both| (both >> ((at & 4) * 8)) as u32);
    let loaded_into_x16_or_x17 = |at: usize| {
        let (adrp, ldr) = (instruction(at)?, instruction(at + 4)?);
        if adrp & 0x9f00_001f != 0x9000_0010 || ldr & 0xffc0_03fe != 0xf940_0210 {
            return None;
        }
        let pages = ((adrp << 8) as i32 >> 13 << 2) | (adrp >> 29 & 3) as i32;
        let page = (at & !0xfff).wrapping_add_signed((pages as isize) << 12);
        load(page + (ldr >> 10 & 0xfff) as usize * 8)
    };
    let mut target = match instruction(address - 4)? {
        BLR_X16 => loaded_into_x16_or_x17(address - 12)?,
        bl if bl >> 26 == 0x25 => {
            (address - 4).wrapping_add_signed(((bl << 6) as i32 >> 4) as isize)
        }
        _ => return None,
    };
    for _ in 0..2 {
        if instruction(target + 8) == Some(BR_X16) || instruction(target + 12) == Some(BR_X17) {
            target = loaded_into_x16_or_x17(target).unwrap_or(target);
        }
    }
    Some(target)
}

/// The registers of the caller of native code that keeps a frame record, given its own: (pc, sp, fp).
#[cfg(target_arch = "x86_64")]
fn caller_by_frame_record(
    sp: usize,
    fp: usize,
    mut load: impl FnMut(usize) -> Option<usize>,
) -> Option<(usize, usize, usize)> {
    const WORD: usize = core::mem::size_of::<usize>();
    if fp < sp || !fp.is_multiple_of(WORD) {
        return None;
    }
    let caller_fp = load(fp)?;
    if caller_fp != 0 && caller_fp <= fp {
        return None;
    }
    Some((
        load(fp.checked_add(WORD)?)?,
        fp.checked_add(2 * WORD)?,
        caller_fp,
    ))
}

/// Through how many frames the registers of one lead, that one counted, up to `most`.
#[cfg(target_arch = "x86_64")]
fn number_of_frames_from(
    (mut pc, mut sp, mut fp): (usize, usize, usize),
    most: usize,
    mut load: impl FnMut(usize) -> Option<usize>,
) -> usize {
    let mut frames = 1;
    while frames < most {
        let caller = match compiled_frame_at_return_address(pc) {
            Some(frame) => caller_of_compiled_frame(frame, sp, fp, &mut load),
            None => caller_by_frame_record(sp, fp, &mut load),
        };
        let Some(caller) = caller else { break };
        (pc, sp, fp) = caller;
        frames += 1;
    }
    frames
}

/// The registers in the lowest frame of compiled code above `sp`: (pc, sp, fp). For code that faulted and keeps no frame record,
/// as glibc's raise() under abort(). The native frames between are lost. What compiled code calls saves the frame pointer first.
/// `load` answers `None` where nothing is mapped, so the search ends with the stack.
///
/// A slot that native code has not written since an earlier, deeper call still holds the return address and the frame pointer of
/// that call. The frames that those name are gone. Followed, they end in whatever has been written over them, or they join the
/// frames that are there further up and pass the lowest ones by. So each word that may be the one is followed, and the one that
/// leads through the most frames is taken: every frame that is there lies on the way from the lowest. Of two that lead through as
/// many the upper one is taken: what is left over lies below what is there.
#[cfg(target_arch = "x86_64")]
fn lowest_compiled_frame(
    sp: usize,
    mut load: impl FnMut(usize) -> Option<usize>,
) -> Option<(usize, usize, usize)> {
    const WORD: usize = core::mem::size_of::<usize>();
    const WORDS_SEARCHED: usize = 8192;
    const MOST_FOLLOWED: usize = 16;
    const MOST_FRAMES_FOLLOWED: usize = 256;
    if !sp.is_multiple_of(WORD) {
        return None;
    }
    let mut best: Option<(usize, (usize, usize, usize))> = None;
    let mut followed = 0;
    for place in (1..WORDS_SEARCHED).map(|index| sp.wrapping_add(index * WORD)) {
        let Some(word) = load(place) else { break };
        if compiled_frame_at_return_address(word).is_none() || !is_behind_call(word, &mut load) {
            continue;
        }
        let Some(fp) = load(place - WORD) else { break };
        let found = (word, place + WORD, fp);
        let frames = number_of_frames_from(found, MOST_FRAMES_FOLLOWED, &mut load);
        // Where the stack is deeper than is followed nothing tells two apart, and the lower one stays.
        if best.is_none_or(|(most, _)| {
            frames > most || (frames == most && frames < MOST_FRAMES_FOLLOWED)
        }) {
            best = Some((frames, found));
        }
        followed += 1;
        if followed == MOST_FOLLOWED {
            break;
        }
    }
    best.map(|(_, found)| found)
}

/// Code compiled with `-mbranch-protection=pac-ret` (an addon, a system
/// library, Bun itself) saves its return addresses signed, in the bits above
/// the address. So does a compiled program where JavaScriptCore has
/// `ENABLE(RETURN_ADDRESS_SIGNING)`. An address without a signature stays as it is.
#[inline(always)]
pub fn strip_return_address_signature(#[allow(unused_mut)] mut address: usize) -> usize {
    #[cfg(target_arch = "aarch64")]
    // SAFETY: XPACLRI works on x30 alone, and is a no-op on a processor
    // without pointer authentication.
    unsafe {
        core::arch::asm!(
            "hint #7", // XPACLRI
            inout("x30") address,
            options(pure, nomem, nostack, preserves_flags),
        )
    };
    address
}

/// The return address that `next()` gave last and the stack pointer in the frame it runs in.
#[derive(Clone, Copy)]
struct Resumed {
    pc: usize,
    sp: usize,
    /// It stands for the instruction that faulted.
    is_at_fault: bool,
}

impl Resumed {
    fn after_return(pc: usize, sp: usize) -> Resumed {
        Resumed {
            pc,
            sp,
            is_at_fault: false,
        }
    }
}

/// Walks the frame-pointer chain, and frames of compiled code by their tables.
pub struct StackIterator {
    pub fp: usize,
    returned_to: Option<Resumed>,
    ma: MemoryAccessor,
}

impl StackIterator {
    // Offset of the saved BP wrt the frame pointer.
    const FP_OFFSET: usize = if cfg!(any(target_arch = "riscv64", target_arch = "riscv32")) {
        2 * core::mem::size_of::<usize>()
    } else {
        0
    };
    // Positive offset of the saved PC wrt the frame pointer.
    const PC_OFFSET: usize = if cfg!(target_arch = "powerpc64") {
        2 * core::mem::size_of::<usize>()
    } else {
        core::mem::size_of::<usize>()
    };

    /// `fp` is required: this function is not `#[inline(always)]`, so a
    /// `frame_address()` call from inside it would read this frame's own rbp —
    /// a frame that no longer exists by the time `next()` dereferences it. Pass
    /// `frame_address()` from the caller (where it inlines) or a context-seeded
    /// value.
    pub fn init(fp: usize) -> StackIterator {
        StackIterator {
            fp,
            returned_to: None,
            ma: MemoryAccessor::INIT,
        }
    }

    pub fn next(&mut self) -> Option<usize> {
        #[cfg(target_arch = "x86_64")]
        if HOLDS_COMPILED_CODE.load(core::sync::atomic::Ordering::Relaxed)
            && let Some(Resumed {
                sp,
                is_at_fault: true,
                ..
            }) = self.returned_to
        {
            return self.caller().or_else(|| {
                let ma = &mut self.ma;
                let (pc, sp, fp) = lowest_compiled_frame(sp, |address| ma.load_usize(address))?;
                self.fp = fp;
                self.returned_to = Some(Resumed::after_return(pc, sp));
                Some(pc)
            });
        }
        self.caller()
    }

    fn caller(&mut self) -> Option<usize> {
        if let Some(resumed) = &mut self.returned_to {
            let is_at_fault = core::mem::take(&mut resumed.is_at_fault);
            let Resumed { pc, sp, .. } = *resumed;
            if let Some(frame) = compiled_frame_at_return_address(pc) {
                let ma = &mut self.ma;
                #[cfg(target_arch = "x86_64")]
                let caller_of_stub = if is_at_fault && frame.is_in_stub {
                    caller_of_faulting_stub(sp, self.fp, |address| ma.load_usize(address))
                } else {
                    None
                };
                #[cfg(not(target_arch = "x86_64"))]
                let caller_of_stub = {
                    let _ = (is_at_fault, frame.is_in_stub);
                    None
                };
                let (caller_pc, caller_sp, caller_fp) = match caller_of_stub {
                    Some(caller) => caller,
                    None => caller_of_compiled_frame(frame, sp, self.fp, |address| {
                        ma.load_usize(address)
                    })?,
                };
                self.fp = caller_fp;
                self.returned_to = Some(Resumed::after_return(caller_pc, caller_sp));
                return Some(caller_pc);
            }
        }

        let fp = self.fp.checked_sub(Self::FP_OFFSET)?;

        // Sanity check.
        if fp == 0 || fp % core::mem::align_of::<usize>() != 0 {
            return None;
        }
        // A frame record lies in its frame, so not below the stack pointer. Code that keeps none has anything in the register: glibc's
        // raise() has the id of the thread there, which every eighth time is aligned, and is an address in the image of a
        // compiled executable, which is loaded low.
        if HOLDS_COMPILED_CODE.load(core::sync::atomic::Ordering::Relaxed)
            && self.returned_to.is_some_and(|resumed| fp < resumed.sp)
        {
            return None;
        }
        let new_fp = self.ma.load_usize(fp)?;

        // The stack grows down, so parent frames must be at addresses strictly
        // greater than the previous one (a self-linked frame would loop). A
        // zero frame pointer signals the last frame.
        if new_fp != 0 && new_fp <= self.fp {
            return None;
        }
        let new_pc =
            strip_return_address_signature(self.ma.load_usize(fp.checked_add(Self::PC_OFFSET)?)?);

        self.returned_to = Some(Resumed::after_return(
            new_pc,
            fp.checked_add(Self::PC_OFFSET + core::mem::size_of::<usize>())?,
        ));
        self.fp = new_fp;

        Some(new_pc)
    }
}

/// The return address in the frame record at `fp`, as `StackIterator` gives it.
///
/// # Safety
/// `fp` is the address of a frame record.
pub unsafe fn return_address_of_frame(fp: usize) -> usize {
    // SAFETY: the caller's.
    let saved = unsafe { *((fp + StackIterator::PC_OFFSET) as *const usize) };
    strip_return_address_signature(saved)
}

/// Capture the current thread's call stack.
///
/// POSIX: walk frame pointers. Windows: `RtlCaptureStackBackTrace` via
/// `.pdata` (rbp is not a reliable frame pointer across all linked code).
///
/// `first_address`, when present, trims every frame above (and including) the
/// capture machinery: frames are dropped until one matches `first_address`.
/// If no frame matches (e.g. inlining moved the boundary), the full untrimmed
/// trace is returned rather than an empty one — a noisier trace beats none.
#[inline(never)]
pub(crate) fn capture_current(first_address: Option<usize>, out: &mut [usize]) -> usize {
    // Miri can neither execute `frame_address`'s inline asm nor follow the
    // frame-pointer chain it returns. An empty trace keeps the debug-only
    // `StoredTrace` captures on the refcount paths interpretable. `cfg!` rather
    // than `#[cfg]` so the walk below stays compiled.
    if cfg!(miri) {
        return 0;
    }
    #[cfg(windows)]
    let n = {
        let cap = out.len().min(u16::MAX as usize) as u32;
        // SAFETY: out is valid for `cap` writes; hash ptr may be null.
        unsafe {
            bun_windows_sys::ntdll::RtlCaptureStackBackTrace(
                0,
                cap,
                out.as_mut_ptr().cast::<*mut core::ffi::c_void>(),
                core::ptr::null_mut(),
            )
        }
    } as usize;
    #[cfg(not(windows))]
    let n = {
        // `frame_address` is `#[inline(always)]`, so this reads
        // `capture_current`'s own fp and seeds the walk from this frame.
        let fp = frame_address();
        let mut it = StackIterator::init(fp);
        let mut n = 0usize;
        while n < out.len() {
            match it.next() {
                Some(addr) => {
                    out[n] = addr;
                    n += 1;
                }
                None => break,
            }
        }
        n
    };
    if let Some(target) = first_address {
        if let Some(skip) = out[..n].iter().position(|&a| a == target) {
            out.copy_within(skip..n, 0);
            return n - skip;
        }
    }
    n
}

#[cfg(windows)]
pub fn with_current_context<R>(run: impl FnOnce(usize, &bun_windows_sys::CONTEXT) -> R) -> R {
    unsafe extern "system" {
        safe fn RtlCaptureContext(context: &mut bun_windows_sys::CONTEXT);
    }
    let mut context = crate::ffi::zeroed();
    RtlCaptureContext(&mut context);
    #[cfg(target_arch = "x86_64")]
    let pc = context.Rip;
    #[cfg(target_arch = "aarch64")]
    let pc = context.Pc;
    run(pc as usize, &context)
}

/// Capture a faulting thread's call stack from the fault context. `pc` is the
/// exact faulting instruction (`ExceptionAddress`) and becomes frame 0.
///
/// The walk is `RtlLookupFunctionEntry` + `RtlVirtualUnwind`
/// seeded from that context, so it starts at the fault frame and the handler's
/// own frames are never in the chain. `rbp` is not a reliable frame pointer
/// across the prebuilt JavaScriptCore/LLInt code, so an fp-walk would derail;
/// `.pdata` is always emitted, so the Rtl unwinder works everywhere.
#[cfg(windows)]
pub fn capture_from_context(
    pc: usize,
    context: Option<&bun_windows_sys::CONTEXT>,
    out: &mut [usize],
) -> usize {
    if out.is_empty() {
        return 0;
    }
    out[0] = pc;
    let mut n = 1usize;
    if let Some(context) = context {
        use bun_windows_sys::{UNW_FLAG_NHANDLER, ntdll};
        // Copy so RtlVirtualUnwind can mutate freely without touching the kernel's record.
        let mut ctx = *context;
        let load = |address: usize| {
            // An aligned word lies in one page, which is all that `is_valid_memory` looks at.
            if !address.is_multiple_of(core::mem::size_of::<usize>()) {
                return None;
            }
            MemoryAccessor {}.load_usize(address)
        };
        // Termination: on x64 RtlVirtualUnwind sets Pc = 0 at the end of the
        // chain; on ARM64 it can leave the CONTEXT entirely unchanged, so a
        // step that changed neither Pc nor Sp is also terminal. An Sp-only or
        // Pc-only check truncates legitimate stacks: an ARM64 fault at prolog
        // offset 0 (or a .pdata-bearing zero-stack leaf) sets Pc = Lr while
        // leaving Sp unchanged, and directly-recursive frames share a return
        // Pc. The `n < out.len()` cap is the ultimate bound.
        while n < out.len() {
            #[cfg(target_arch = "x86_64")]
            let (control_pc, control_sp) = (ctx.Rip, ctx.Rsp);
            #[cfg(target_arch = "aarch64")]
            let (control_pc, control_sp) = (ctx.Pc, ctx.Sp);
            let mut image_base: u64 = 0;
            // SAFETY: `control_pc` is a code address from the fault context;
            // `image_base` is valid for write; history table may be null.
            let rf = unsafe {
                ntdll::RtlLookupFunctionEntry(control_pc, &mut image_base, core::ptr::null_mut())
            };
            // The one row that compiled code has passes over its frames without a frame record.
            let compiled_frame = if rf.is_null()
                || HOLDS_COMPILED_CODE.load(core::sync::atomic::Ordering::Relaxed)
            {
                compiled_frame_at_return_address(control_pc as usize)
            } else {
                None
            };
            if let Some(compiled_frame) = compiled_frame {
                #[cfg(target_arch = "x86_64")]
                let frame_pointer = ctx.Rbp;
                #[cfg(target_arch = "aarch64")]
                let frame_pointer = ctx.Fp;
                let Some((caller_pc, caller_sp, caller_fp)) = caller_of_compiled_frame(
                    compiled_frame,
                    control_sp as usize,
                    frame_pointer as usize,
                    load,
                ) else {
                    break;
                };
                #[cfg(target_arch = "x86_64")]
                {
                    ctx.Rip = caller_pc as u64;
                    ctx.Rsp = caller_sp as u64;
                    ctx.Rbp = caller_fp as u64;
                }
                #[cfg(target_arch = "aarch64")]
                {
                    ctx.Pc = caller_pc as u64;
                    ctx.Sp = caller_sp as u64;
                    ctx.Fp = caller_fp as u64;
                }
            } else if rf.is_null() {
                // Leaf function with no `.pdata` entry: manually pop the
                // return address. On x64 it is at `[Rsp]`; on ARM64 it is in
                // `Lr`. An ARM64 leaf allocates no stack (bl does not push),
                // so `Sp` is correctly left unchanged here.
                #[cfg(target_arch = "x86_64")]
                {
                    let Some(return_address) = load(ctx.Rsp as usize) else {
                        break;
                    };
                    ctx.Rip = return_address as u64;
                    ctx.Rsp += 8;
                }
                #[cfg(target_arch = "aarch64")]
                {
                    if ctx.Lr == control_pc {
                        break;
                    }
                    ctx.Pc = ctx.Lr;
                }
            } else {
                let mut handler_data: *mut core::ffi::c_void = core::ptr::null_mut();
                let mut establisher_frame: u64 = 0;
                // SAFETY: `rf` and `image_base` came from RtlLookupFunctionEntry
                // for `control_pc`; `ctx` is a valid local CONTEXT; out-params
                // are valid for write; ContextPointers may be null.
                unsafe {
                    ntdll::RtlVirtualUnwind(
                        UNW_FLAG_NHANDLER,
                        image_base,
                        control_pc,
                        rf,
                        &mut ctx,
                        &mut handler_data,
                        &mut establisher_frame,
                        core::ptr::null_mut(),
                    );
                }
            }
            #[cfg(target_arch = "x86_64")]
            let (next_pc, next_sp) = (ctx.Rip, ctx.Rsp);
            #[cfg(target_arch = "aarch64")]
            let (next_pc, next_sp) = (ctx.Pc, ctx.Sp);
            if next_pc == 0 || (next_pc == control_pc && next_sp == control_sp) {
                break;
            }
            out[n] = next_pc as usize;
            n += 1;
        }
    }
    n
}

#[cfg(not(windows))]
fn walk(mut it: StackIterator, out: &mut [usize]) -> usize {
    let mut n = 0usize;
    while n < out.len() {
        match it.next() {
            Some(addr) => {
                out[n] = addr;
                n += 1;
            }
            None => break,
        }
    }
    n
}

/// Walks frame pointers from the registers at the fault, and `pc` becomes frame 0. On x86-64 many frames of ahead-of-time compiled code have no
/// frame record: where the fault lies in one, the frame-pointer chain starts at a caller far up the stack, and the callers in
/// between are found from the stack pointer and the tables. `behind_pc` lies behind the start of the instruction at `pc` and
/// not behind its end: the tables are asked about return addresses.
#[cfg(not(windows))]
pub fn capture_from_fault(
    pc: usize,
    behind_pc: usize,
    fp: usize,
    sp: usize,
    out: &mut [usize],
) -> usize {
    if out.is_empty() {
        return 0;
    }
    // Without FEAT_FPAC a return address that fails to authenticate gets bits in that place, and the return to it faults.
    out[0] = strip_return_address_signature(pc);
    let mut it = StackIterator::init(fp);
    if cfg!(target_arch = "x86_64") {
        it.returned_to = Some(Resumed {
            pc: behind_pc,
            sp,
            is_at_fault: true,
        });
    }
    1 + walk(it, &mut out[1..])
}
