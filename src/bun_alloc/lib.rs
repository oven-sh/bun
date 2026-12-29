// bun_alloc is the T0 foundation crate that bun_threading and bun_collections
// depend on; importing either to satisfy the disallowed-types lint would create
// a dependency cycle.
#![allow(clippy::disallowed_types)]
#![feature(allocator_ext, core_io_borrowed_buf)]
// `#[thread_local]` (vs the `thread_local!` macro) compiles to a bare
// `__thread` slot — single `mov reg, fs:[OFFSET]` access, no `LocalKey`
// `__getit()` wrapper, no lazy-init flag check, no dtor-registration probe.
// Used for the per-allocation hot-path TLS in `ast_alloc::AST_ALLOC`.
#![feature(thread_local)]

use core::alloc::Layout;
use core::mem::{MaybeUninit, size_of};
use core::ptr::{NonNull, addr_of_mut};
use core::sync::atomic::{AtomicU64, Ordering};
use std::collections::HashMap;
use std::io::{BorrowedBuf, BorrowedCursor, Write};

pub enum LinkedSignatures {}

// ──────────────────────────────────────────────────────────────────────────
// Re-exports
// ──────────────────────────────────────────────────────────────────────────

#[cfg(not(miri))]
pub use bun_malloc as mimalloc;
pub mod c_thunks;
#[cfg(miri)]
#[path = "miri.rs"]
pub mod mimalloc;

// PORTING.md §Allocators: AST crates thread an `Arena`; non-AST use Vec/Box
// (global mimalloc). `Arena` is the real per-heap `MimallocArena` — unlike
// `bumpalo::Bump`, it supports per-allocation free + realloc, so `ArenaVec`
// no longer leaks on grow.
pub use mimalloc_arena::{
    BlockChunk, CAN_DISCARD_PAGES, FreeInProgress, MimallocArena, discard_whole_pages,
};
pub type Arena = MimallocArena;
mod baby_vec;
pub use baby_vec::BabyVec;
mod arena_box;
pub use arena_box::ArenaBox;
/// Arena-backed `Vec` with `u32` length/capacity.
/// 24 B (vs 32 B for `Vec<T, &'a MimallocArena>`); the
/// allocator handle is kept inline for lifetime checking. Growth/free route
/// through `<&MimallocArena as Allocator>` (= `mi_heap_realloc_aligned` /
/// `mi_free`); reclaimed on arena `reset`/`Drop`.
pub type ArenaVec<'a, T> = BabyVec<T, &'a MimallocArena>;
pub use mimalloc_arena::{ArenaString, ArenaVecExt};

/// `bumpalo::collections::Vec::from_iter_in` parity for [`ArenaVec`].
#[inline]
pub fn vec_from_iter_in<'a, T, I>(iter: I, arena: &'a MimallocArena) -> ArenaVec<'a, T>
where
    I: IntoIterator<Item = T>,
{
    let iter = iter.into_iter();
    let (lo, _) = iter.size_hint();
    let mut v = ArenaVec::with_capacity_in(lo, arena);
    v.extend(iter);
    v
}

/// Re-tag an [`ArenaVec`]'s allocator handle to `dst` without copying data.
///
/// Sound because `<&MimallocArena as Allocator>` is heap-agnostic on the
/// existing buffer:
/// - `deallocate` → `mi_free(ptr)`: looks up the owning heap from the pointer's
///   page metadata; works from any thread on any heap's allocation.
/// - `grow`/`shrink` → `mi_heap_realloc_aligned(dst, ptr, ..)`: returns `ptr`
///   in-place if it fits (read-only `mi_usable_size`), else allocs on `dst`,
///   `memcpy`s, then `mi_free(ptr)`.
///
/// The original arena is never `mi_heap_malloc`-ed from again via this `Vec`,
/// so the [`MimallocArena`] single-thread-alloc contract is preserved.
#[inline]
pub fn transfer_arena<'a, T>(v: &mut ArenaVec<'a, T>, dst: &'a MimallocArena) {
    v.set_allocator(dst);
}

/// `bumpalo::format!` parity — `arena_format!(in arena, "...", ..)` →
/// [`ArenaString`].
#[macro_export]
macro_rules! arena_format {
    (in $arena:expr, $($arg:tt)*) => {{
        let mut __s = $crate::ArenaString::new_in($arena);
        ::core::fmt::Write::write_fmt(&mut __s, ::core::format_args!($($arg)*))
            .expect("ArenaString::write_fmt is infallible");
        __s
    }};
}

/// `bun.use_mimalloc` — false under ASAN, where the global allocator is `std::alloc::System`.
pub const USE_MIMALLOC: bool = cfg!(not(bun_asan));

// ── Allocator modules: per-module disposition (PORTING.md §Allocators) ──
//
//   MimallocArena            → prefer `bun_alloc::Arena` (= bumpalo::Bump)
pub mod stack_fallback;

/// Raw alloc/free matching the `#[global_allocator]` (`mi_*` normally, libc under ASAN).
pub mod default_alloc {
    use core::ffi::c_void;

    #[inline]
    pub fn malloc(size: usize) -> *mut c_void {
        if cfg!(bun_asan) {
            // SAFETY: `libc::malloc` has no input preconditions; null on failure.
            unsafe { libc::malloc(size) }
        } else {
            crate::mimalloc::mi_malloc(size)
        }
    }

    /// Zeros, at a multiple of `align`, which is a power of two.
    #[cfg(bun_hardened_malloc)]
    pub(crate) fn zalloc_aligned(size: usize, align: usize) -> *mut c_void {
        if cfg!(bun_asan) {
            let mut block = core::ptr::null_mut();
            // SAFETY: the alignment is a power of two and a multiple of a pointer's size, and a block that was allocated has `size` bytes.
            unsafe {
                if libc::posix_memalign(&raw mut block, align.max(size_of::<usize>()), size) != 0 {
                    return core::ptr::null_mut();
                }
                block.write_bytes(0, size);
            }
            block
        } else {
            crate::mimalloc::mi_zalloc_auto_align(size, align)
        }
    }

    /// # Safety
    /// `ptr` must be null or a live allocation from the default allocator.
    #[inline]
    pub unsafe fn realloc(ptr: *mut c_void, new_size: usize) -> *mut c_void {
        if cfg!(bun_asan) {
            // SAFETY: caller guarantees `ptr` is null or a live libc allocation
            // (the default allocator under ASAN).
            unsafe { libc::realloc(ptr, new_size) }
        } else {
            // SAFETY: caller guarantees `ptr` is null or a live mimalloc allocation.
            unsafe { crate::mimalloc::mi_realloc(ptr, new_size) }
        }
    }

    /// # Safety
    /// `ptr` must be null or a live allocation from the default allocator.
    #[inline]
    pub unsafe fn free(ptr: *mut c_void) {
        if cfg!(bun_asan) {
            // SAFETY: caller guarantees `ptr` is null or a live libc allocation
            // (the default allocator under ASAN).
            unsafe { libc::free(ptr) }
        } else {
            // SAFETY: caller guarantees `ptr` is null or a live mimalloc allocation.
            unsafe { crate::mimalloc::mi_free(ptr) }
        }
    }

    /// # Safety
    /// `ptr` must be null or a live allocation from the default allocator.
    #[inline]
    pub unsafe fn usable_size(ptr: *const c_void) -> usize {
        if ptr.is_null() {
            return 0;
        }
        // Under `bun_asan` the global allocator is `std::alloc::System`, so the
        // size must come from libc, not mimalloc — and the symbol differs per
        // OS (`malloc_usable_size` on Linux, `malloc_size` on macOS). `bun_asan`
        // is only ever set on Linux or macOS, so the catch-all (non-asan, every
        // `check-all` target including Windows) stays on mimalloc.
        #[cfg(all(bun_asan, target_os = "linux"))]
        return unsafe { libc::malloc_usable_size(ptr.cast_mut()) };
        #[cfg(all(bun_asan, target_os = "macos"))]
        return unsafe { libc::malloc_size(ptr) };
        // SAFETY: caller guarantees `ptr` is a live mimalloc allocation (the
        // non-null check above already handled null).
        #[cfg(not(any(all(bun_asan, target_os = "linux"), all(bun_asan, target_os = "macos"))))]
        return unsafe { crate::mimalloc::mi_usable_size(ptr) };
    }
}

pub use stack_fallback::ArenaPtr;

#[path = "MimallocArena.rs"]
pub mod mimalloc_arena;

pub mod ast_alloc;
pub use ast_alloc::{AstAlloc, AstBox, AstVec, ast_box};

// ── tier-0 local primitives ───────────────────────────────────────────────
// Real, self-contained helpers used by the BSS containers below. These are the
// canonical tier-0 definitions, re-exported by higher tiers (`bun_paths::SEP_STR`,
// `bun_core::strings::trim_right`, `bun_core::strings::trim_right`).

/// `"\\"` on Windows, `"/"` elsewhere.
/// Canonical tier-0 definition; re-exported by `bun_paths::SEP_STR`.
pub const SEP_STR: &str = if cfg!(windows) { "\\" } else { "/" };

/// `b'\\'` on Windows, `b'/'` elsewhere.
/// Canonical tier-0 definition; re-exported by `bun_paths::SEP` / `bun_core::SEP`.
pub const SEP: u8 = if cfg!(windows) { b'\\' } else { b'/' };

/// Canonical tier-0 definition; re-exported by `bun_core::strings::trim_right`.
#[inline]
pub fn trim_right<'a>(s: &'a [u8], chars: &[u8]) -> &'a [u8] {
    let mut end = s.len();
    while end > 0 && chars.contains(&s[end - 1]) {
        end -= 1;
    }
    &s[..end]
}

/// Canonical tier-0 definition; re-exported by `bun_core::strings::trim_left`.
#[inline]
pub fn trim_left<'a>(s: &'a [u8], chars: &[u8]) -> &'a [u8] {
    let mut begin = 0usize;
    while begin < s.len() && chars.contains(&s[begin]) {
        begin += 1;
    }
    &s[begin..]
}

/// Strip `chars` from both ends.
/// Canonical tier-0 definition; re-exported by `bun_core::strings::trim`.
#[inline]
pub fn trim<'a>(s: &'a [u8], chars: &[u8]) -> &'a [u8] {
    trim_right(trim_left(s, chars), chars)
}

// ─── ascii-lowercase helpers ──────────────────────────────────────────────
// `bun_core::strings` re-exports `copy_lowercase` and `ascii_lowercase_buf`.

/// ASCII-lowercase
/// `in_` into `out` (which must be at least `in_.len()`), returning the
/// written prefix. Memcpy-runs + per-uppercase-byte fixup; identical output
/// to a byte-at-a-time `to_ascii_lowercase` zip.
pub fn copy_lowercase<'a>(in_: &[u8], out: &'a mut [u8]) -> &'a [u8] {
    let mut in_slice = in_;
    // Reshaped for borrowck — track output offset instead of reslicing &mut.
    let mut out_off: usize = 0;

    'begin: loop {
        for (i, &c) in in_slice.iter().enumerate() {
            if let b'A'..=b'Z' = c {
                out[out_off..out_off + i].copy_from_slice(&in_slice[0..i]);
                out[out_off + i] = c.to_ascii_lowercase();
                let end = i + 1;
                in_slice = &in_slice[end..];
                out_off += end;
                continue 'begin;
            }
        }

        out[out_off..out_off + in_slice.len()].copy_from_slice(in_slice);
        break;
    }

    &out[0..in_.len()]
}

/// Lowercase `input` into a fresh `[u8; N]` stack buffer, returning
/// `Some((buf, input.len()))` or `None` if `input.len() > N`. The unused tail
/// of `buf` is zero-filled. Covers the ubiquitous "lowercase a short key into
/// a stack buffer, then look it up in a length-gated map" pattern.
#[inline]
pub fn ascii_lowercase_buf<const N: usize>(input: &[u8]) -> Option<([u8; N], usize)> {
    if input.len() > N {
        return None;
    }
    let mut buf = [0u8; N];
    copy_lowercase(input, &mut buf[..input.len()]);
    Some((buf, input.len()))
}

/// Wrap a raw allocator pointer in the `Result<NonNull<[u8]>, AllocError>`
/// shape `core::alloc::Allocator` wants. Null → `Err(AllocError)`. Generic
/// over the pointee so mimalloc's `*mut c_void` returns pass straight in.
#[inline(always)]
pub(crate) fn alloc_result<T>(
    p: *mut T,
    size: usize,
) -> core::result::Result<NonNull<[u8]>, core::alloc::AllocError> {
    NonNull::new(p.cast::<u8>())
        .map(|p| NonNull::slice_from_raw_parts(p, size))
        .ok_or(core::alloc::AllocError)
}

/// Number of bytes the formatted args would produce.
///
/// Drives a discarding `fmt::Write` that only sums `s.len()` — no allocation,
/// no UTF-8 validation beyond what the formatter already did. Lives here in
/// T0 so higher tiers (`bun_core::fmt::count` re-exports this) and `bun_alloc`
/// itself can share the single implementation.
#[inline]
pub fn fmt_count(args: core::fmt::Arguments<'_>) -> usize {
    struct Discarding(usize);
    impl core::fmt::Write for Discarding {
        #[inline]
        fn write_str(&mut self, s: &str) -> core::fmt::Result {
            self.0 += s.len();
            Ok(())
        }
    }
    let mut w = Discarding(0);
    // Infallible: our `write_str` never errors.
    let _ = core::fmt::write(&mut w, args);
    w.0
}

/// `core::fmt::Write` adapter over a borrowed `&mut [u8]` — the engine behind
/// [`buf_print`] / [`buf_print_len`] (and `bun_core::fmt::buf_print_z`).
///
/// `bun_core::fmt` re-exports it and adds an `io::Write` impl for write-only
/// sites.
pub struct SliceCursor<'a> {
    pub buf: &'a mut [u8],
    pub at: usize,
}
impl<'a> SliceCursor<'a> {
    #[inline]
    pub fn new(buf: &'a mut [u8]) -> Self {
        Self { buf, at: 0 }
    }
}
impl core::fmt::Write for SliceCursor<'_> {
    #[inline]
    fn write_str(&mut self, s: &str) -> core::fmt::Result {
        let bytes = s.as_bytes();
        let end = self.at + bytes.len();
        if end > self.buf.len() {
            return Err(core::fmt::Error);
        }
        self.buf[self.at..end].copy_from_slice(bytes);
        self.at = end;
        Ok(())
    }
}

/// Render the formatted args into `buf`, returning the written sub-slice.
/// Fails (`fmt::Error`) when `buf` is too short.
pub fn buf_print<'a>(
    buf: &'a mut [u8],
    args: core::fmt::Arguments<'_>,
) -> core::result::Result<&'a [u8], core::fmt::Error> {
    let mut c = SliceCursor { buf, at: 0 };
    core::fmt::write(&mut c, args)?;
    let len = c.at;
    Ok(&c.buf[..len])
}

/// [`buf_print`] returning only the byte count.
#[inline]
pub fn buf_print_len(
    buf: &mut [u8],
    args: core::fmt::Arguments<'_>,
) -> core::result::Result<usize, core::fmt::Error> {
    let mut c = SliceCursor { buf, at: 0 };
    core::fmt::write(&mut c, args)?;
    Ok(c.at)
}

// ── RAII Mutex ────────────────────────────────────────────────────────────
// LAYERING: `bun_alloc` is below `bun_threading` in the crate graph, so the
// futex-backed `bun_threading::Mutex` is unavailable here; `std::sync` (itself
// futex-backed since Rust 1.62) is the dependency-free stand-in.
struct Mutex<T>(std::sync::Mutex<T>);
impl<T> Mutex<T> {
    const fn new(value: T) -> Self {
        Self(std::sync::Mutex::new(value))
    }
    #[inline]
    fn lock(&self) -> std::sync::MutexGuard<'_, T> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

// Per PORTING.md type map: `OOM!T` / `error{OutOfMemory}!T` → `Result<T, bun_alloc::AllocError>`.
// This is the crate root, so define it here. Re-exported as `bun_core::OOM`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AllocError;

impl core::fmt::Display for AllocError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.write_str("OutOfMemory")
    }
}
impl core::error::Error for AllocError {}

/// Stamp out `impl From<AllocError> for $t { → $t::OutOfMemory }` for one or
/// more local error enums. Expansion is byte-identical to the hand-written
/// 3-line impls this replaces.
#[macro_export]
macro_rules! oom_from_alloc {
    ($($t:ty),+ $(,)?) => { $(
        impl ::core::convert::From<$crate::AllocError> for $t {
            #[inline]
            fn from(_: $crate::AllocError) -> Self { <$t>::OutOfMemory }
        }
    )+ };
}

#[cfg(bun_hardened_malloc)]
use mimalloc::MI_MAX_ALIGN_SIZE;

/// A `Box` for a value that has bytes of input in it, such as the state of a hash. With `bun_hardened_malloc` it lies outside of the domain of Rust's
/// objects, among what C allocates: `GlobalAlloc` would take it for an object, by its alignment.
#[cfg(not(bun_hardened_malloc))]
pub type ApartBox<T> = Box<T>;

#[cfg(bun_hardened_malloc)]
pub struct ApartBox<T>(core::ptr::NonNull<T>);

/// Zeros for a `T` in an [`ApartBox`], if there is memory.
#[cfg(not(bun_hardened_malloc))]
pub fn try_apart_zeroed<T>() -> Option<ApartBox<MaybeUninit<T>>> {
    Box::try_new_zeroed().ok()
}

#[cfg(bun_hardened_malloc)]
pub use apart_box::try_apart_zeroed;

#[cfg(bun_hardened_malloc)]
mod apart_box {
    use super::{ApartBox, MI_MAX_ALIGN_SIZE, default_alloc};
    use core::mem::MaybeUninit;
    use core::ops::{Deref, DerefMut};
    use core::ptr::NonNull;

    impl<T> ApartBox<T> {
        pub fn new(value: T) -> Self {
            const { assert!(size_of::<T>() > 0 && align_of::<T>() <= MI_MAX_ALIGN_SIZE) };
            let Some(block) = NonNull::new(default_alloc::malloc(size_of::<T>()).cast::<T>())
            else {
                crate::out_of_memory()
            };
            // SAFETY: the block was just allocated, with the size of `T` and at least its alignment.
            unsafe { block.write(value) };
            Self(block)
        }
    }

    pub fn try_apart_zeroed<T>() -> Option<ApartBox<MaybeUninit<T>>> {
        const { assert!(size_of::<T>() > 0) };
        NonNull::new(default_alloc::zalloc_aligned(size_of::<T>(), align_of::<T>()).cast())
            .map(ApartBox)
    }

    impl<T> ApartBox<MaybeUninit<T>> {
        /// # Safety
        /// As for `Box::assume_init`.
        pub unsafe fn assume_init(self) -> ApartBox<T> {
            ApartBox(core::mem::ManuallyDrop::new(self).0.cast())
        }
    }

    impl<T> Deref for ApartBox<T> {
        type Target = T;
        #[inline]
        fn deref(&self) -> &T {
            // SAFETY: the value was written by `new`, or (of `MaybeUninit`) needs no writing, and it lives until `drop`.
            unsafe { self.0.as_ref() }
        }
    }

    impl<T> DerefMut for ApartBox<T> {
        #[inline]
        fn deref_mut(&mut self) -> &mut T {
            // SAFETY: as in `deref`, and `self` is the only owner.
            unsafe { self.0.as_mut() }
        }
    }

    impl<T> Drop for ApartBox<T> {
        fn drop(&mut self) {
            // SAFETY: this is the only owner. The block came from `default_alloc`.
            unsafe {
                self.0.drop_in_place();
                default_alloc::free(self.0.as_ptr().cast());
            }
        }
    }

    impl<T: Clone> Clone for ApartBox<T> {
        fn clone(&self) -> Self {
            Self::new((**self).clone())
        }
    }

    // SAFETY: it owns a `T`, as a `Box` does.
    unsafe impl<T: Send> Send for ApartBox<T> {}
    // SAFETY: as above.
    unsafe impl<T: Sync> Sync for ApartBox<T> {}
}

// ──────────────────────────────────────────────────────────────────────────
// Symbols hoisted DOWN into T0 so higher tiers can re-import without cycles.
// ──────────────────────────────────────────────────────────────────────────

// ── out_of_memory ─────────────────────────────────────────────────────────
// `bun_alloc` is T0 and cannot depend on `bun_crash_handler`, so the upward
// call is routed through a `declare_linked!` symbol defined by
// `bun_crash_handler`. Resolved at link time → the target lives in read-only
// `.text`, so memory corruption cannot redirect it (the previous `AtomicPtr`
// slot was writable). Under `cfg(test)` (this crate's standalone test binary
// does not link `bun_crash_handler`) the fallback is a direct abort.

#[cfg(not(test))]
bun_dispatch::declare_linked! {
    fn __bun_crash_handler_out_of_memory() -> !;
}

#[cold]
#[inline(never)]
pub fn out_of_memory() -> ! {
    #[cfg(not(test))]
    {
        __bun_crash_handler_out_of_memory()
    }
    #[cfg(test)]
    {
        let _ = std::io::Write::write_all(&mut std::io::stderr(), b"bun: out of memory\n");
        std::process::abort()
    }
}

// ── page_size ─────────────────────────────────────────────────────────────
// Cached via OnceLock per PORTING.md §Concurrency (was lazy-init in std).

static PAGE_SIZE: std::sync::OnceLock<usize> = std::sync::OnceLock::new();

#[inline]
pub fn page_size() -> usize {
    *PAGE_SIZE.get_or_init(|| {
        #[cfg(unix)]
        {
            // By-value `c_int` in / `c_long` out; POSIX `sysconf` has no
            // memory-safety preconditions (unknown `name` returns -1/EINVAL),
            // so `safe fn` discharges the link-time proof.
            unsafe extern "C" {
                safe fn sysconf(name: core::ffi::c_int) -> core::ffi::c_long;
            }
            sysconf(libc::_SC_PAGESIZE) as usize
        }
        #[cfg(windows)]
        {
            // Local `#[repr(C)]` mirror so this crate stays leaf (no
            // `windows-sys` dep — see PORTING.md §Crate map). Only
            // `dwPageSize` is read; the rest is opaque padding sized to
            // `sizeof(SYSTEM_INFO)` (48 bytes on both x86 and x64).
            #[repr(C)]
            struct SystemInfo {
                _w_processor_architecture: u16,
                _w_reserved: u16,
                dw_page_size: u32,
                _tail: [*mut core::ffi::c_void; 3],
                _ints: [u32; 5],
            }
            unsafe extern "system" {
                // `&mut SystemInfo` is ABI-identical to `LPSYSTEM_INFO` (thin
                // non-null pointer to a `#[repr(C)]` struct); kernel32 fully
                // initialises every field. No other preconditions, so `safe fn`
                // discharges the link-time proof and the caller needs no `unsafe`.
                safe fn GetSystemInfo(lpSystemInfo: &mut SystemInfo);
            }
            let mut info = SystemInfo {
                _w_processor_architecture: 0,
                _w_reserved: 0,
                dw_page_size: 0,
                _tail: [core::ptr::null_mut(); 3],
                _ints: [0; 5],
            };
            GetSystemInfo(&mut info);
            info.dw_page_size as usize
        }
    })
}

/// Port of `WTFStringImplStruct` — must match WebKit's `WTF::StringImpl` layout.
///
/// `m_state` is interior-mutable: Rust, C++ and other threads write it behind a `&Self`.
#[repr(C)]
pub struct WTFStringImplStruct {
    /// `Atomic<uint64_t> m_state`: the hash and flags in its low 32 bits, the reference count in its high 32.
    pub(crate) m_state: AtomicU64,
    pub m_ptr: WTFStringImplPtr,
    pub(crate) m_length: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub union WTFStringImplPtr {
    pub latin1: *const u8,
    pub utf16: *const u16,
}

/// `*WTFStringImplStruct` — always non-null when `tag == WTFStringImpl`.
pub type WTFStringImpl = *mut WTFStringImplStruct;

impl WTFStringImplStruct {
    // ---------------------------------------------------------------------
    // These details must stay in sync with WTFStringImpl.h in WebKit!
    // ---------------------------------------------------------------------
    pub(crate) const S_HASH_FLAG_8BIT_BUFFER: u32 = 1 << 2;
    pub(crate) const S_HASH_FLAG_STRING_KIND_IS_ATOM: u32 = 1 << 4;
    pub(crate) const S_HASH_FLAG_STRING_KIND_IS_SYMBOL: u32 = 1 << 5;
    /// `s_hashMaskStringKind`: both flags are clear in a string that is in neither the atom table nor the symbol registry.
    const S_HASH_MASK_STRING_KIND: u32 =
        Self::S_HASH_FLAG_STRING_KIND_IS_ATOM | Self::S_HASH_FLAG_STRING_KIND_IS_SYMBOL;
    /// The bottom bit in the ref count indicates a static (immortal) string.
    pub(crate) const S_REF_COUNT_FLAG_IS_STATIC_STRING: u32 = 0x1;
    /// This allows us to ref / deref without disturbing the static string flag.
    pub(crate) const S_REF_COUNT_INCREMENT: u32 = 0x2;
    /// One reference, where `m_state` counts them: `s_refCountIncrementBits`.
    const S_REF_COUNT_INCREMENT_BITS: u64 = (Self::S_REF_COUNT_INCREMENT as u64) << 32;

    /// `State::hashAndFlags`: the low half of `m_state`.
    #[inline(always)]
    fn hash_and_flags(&self) -> u32 {
        self.m_state.load(Ordering::Relaxed) as u32
    }
    /// `State::refCount` of a value of `m_state`: its high half, the count and the static flag.
    #[inline(always)]
    const fn ref_count_half(state: u64) -> u32 {
        (state >> 32) as u32
    }
    #[inline]
    pub fn length(&self) -> u32 {
        self.m_length
    }
    #[inline]
    pub fn is_8bit(&self) -> bool {
        (self.hash_and_flags() & Self::S_HASH_FLAG_8BIT_BUFFER) != 0
    }
    #[inline]
    pub fn byte_length(&self) -> usize {
        if self.is_8bit() {
            self.m_length as usize
        } else {
            (self.m_length as usize) * 2
        }
    }
    #[inline]
    pub fn memory_cost(&self) -> usize {
        self.byte_length()
    }
    #[inline]
    pub fn ref_count(&self) -> u32 {
        Self::ref_count_half(self.m_state.load(Ordering::Relaxed)) / Self::S_REF_COUNT_INCREMENT
    }
    /// Inline port of `WTF::StringImpl::ref()`.
    ///
    /// Cross-language LTO does not inline the `Bun__WTFStringImpl__ref` C++
    /// shim into Rust callers (2151 out-of-line `callq` sites in the release
    /// binary), so the body is reimplemented here.
    /// `Relaxed` matches WebKit's
    /// `m_state.exchangeAdd<MemoryOrder::Relaxed>(s_refCountIncrementBits)`.
    /// The count of a static string is never written: every thread uses the same static atoms, and each write to one would take its cache line away from all the other threads.
    #[inline]
    pub fn r#ref(&self) {
        let state = self.m_state.load(Ordering::Relaxed);
        if Self::ref_count_half(state) & Self::S_REF_COUNT_FLAG_IS_STATIC_STRING != 0 {
            return;
        }
        let old = Self::ref_count_half(
            self.m_state
                .fetch_add(Self::S_REF_COUNT_INCREMENT_BITS, Ordering::Relaxed),
        );
        debug_assert!(old > 0); // hasAtLeastOneRef — also true for static (flag bit set)
        debug_assert!(
            old.wrapping_add(Self::S_REF_COUNT_INCREMENT) / Self::S_REF_COUNT_INCREMENT
                > old / Self::S_REF_COUNT_INCREMENT
                || old & Self::S_REF_COUNT_FLAG_IS_STATIC_STRING != 0
        );
    }
    /// Inline port of `WTF::StringImpl::deref()`, with a subtract where that has a compare-exchange:
    /// this does not notice contention, so it never makes a name immortal.
    ///
    /// At most one `lock xadd`; only the last-ref branch crosses FFI
    /// to `StringImpl::destroy`. `Release` matches WebKit's `m_state.exchangeSub<MemoryOrder::Release>(s_refCountIncrementBits)`, which `hasOneRef()` and `~StringImpl()` acquire.
    #[inline]
    pub fn deref(&self) {
        // One load: the count and the kind of the string are in the same word.
        let state = self.m_state.load(Ordering::Relaxed);
        let count = Self::ref_count_half(state);
        if count & Self::S_REF_COUNT_FLAG_IS_STATIC_STRING != 0 {
            return;
        }
        // The only reference to a string that is neither an atom nor a symbol is not subtracted: the string is in no table, and only
        // a thread that holds a reference can put it into one, so nobody else can reach it any more.
        // The atom table and the symbol registry hold their strings without a reference, and `tryRef()` takes one on any thread until
        // the count is zero. So an atom or a symbol is counted down atomically, as in `StringImpl::derefSlowCase()`.
        let is_atom_or_symbol = (state as u32 & Self::S_HASH_MASK_STRING_KIND) != 0;
        if count != Self::S_REF_COUNT_INCREMENT || is_atom_or_symbol {
            let old = Self::ref_count_half(
                self.m_state
                    .fetch_sub(Self::S_REF_COUNT_INCREMENT_BITS, Ordering::Release),
            );
            debug_assert!(old > 0); // hasAtLeastOneRef
            if old != Self::S_REF_COUNT_INCREMENT {
                return;
            }
        }
        // Last reference dropped — hand the impl to C++ for
        // destruction (handles substring/symbol/external buffer ownership).
        // SAFETY: no thread holds a reference or can get one: the count is zero, or it is one and no table has the string. `self` is not touched again after this call.
        unsafe { Bun__WTFStringImpl__destroy(self) };
    }
    /// Borrow `len` raw bytes from `m_ptr`. The `latin1` arm of the `repr(C)`
    /// union is a valid byte pointer regardless of encoding (both arms share
    /// the same offset). Centralises the `from_raw_parts(m_ptr.latin1, …)` used
    /// by `byte_slice` / `latin1_slice` / `utf8_slice`.
    #[inline(always)]
    pub fn raw_bytes(&self, len: usize) -> &[u8] {
        // SAFETY: `m_ptr.latin1` points at the impl's character buffer for the
        // lifetime of `self`; every caller passes `len ≤ byte_length()`.
        unsafe { core::slice::from_raw_parts(self.m_ptr.latin1, len) }
    }
    #[inline]
    pub fn byte_slice(&self) -> &[u8] {
        self.raw_bytes(self.byte_length())
    }
    #[inline]
    pub fn latin1_slice(&self) -> &[u8] {
        debug_assert!(self.is_8bit());
        self.raw_bytes(self.m_length as usize)
    }
    #[inline]
    pub fn utf16_slice(&self) -> &[u16] {
        debug_assert!(!self.is_8bit());
        // SAFETY: WebKit guarantees m_ptr.utf16 valid for m_length u16s when !8-bit.
        unsafe { core::slice::from_raw_parts(self.m_ptr.utf16, self.m_length as usize) }
    }
    #[inline]
    pub fn utf16_byte_length(&self) -> usize {
        if self.is_8bit() {
            self.m_length as usize * 2
        } else {
            self.m_length as usize
        }
    }
    #[inline]
    pub fn is_atom(&self) -> bool {
        (self.hash_and_flags() & Self::S_HASH_FLAG_STRING_KIND_IS_ATOM) != 0
    }
    #[inline]
    pub fn is_symbol(&self) -> bool {
        (self.hash_and_flags() & Self::S_HASH_FLAG_STRING_KIND_IS_SYMBOL) != 0
    }
    #[inline]
    pub fn is_thread_isolated(&self) -> bool {
        WTFStringImpl__isThreadIsolated(self)
    }
    #[inline]
    pub fn is_thread_shareable(&self) -> bool {
        WTFStringImpl__isThreadShareable(self)
    }
    /// Compute the hash() if necessary
    #[inline]
    pub fn ensure_hash(&self) {
        Bun__WTFStringImpl__ensureHash(self);
    }
    /// The same for the same text in either encoding.
    #[inline]
    pub fn hash(&self) -> u32 {
        WTFStringImpl__hash(self)
    }
    #[inline]
    pub fn borrows_characters(&self) -> bool {
        WTFStringImpl__borrowsCharacters(self)
    }
}

unsafe extern "C" {
    // `&WTFStringImplStruct` is ABI-identical to the C++ `StringImpl*` (thin
    // non-null pointer to a `#[repr(C)]` struct). C++-side mutation lands in
    // `m_state`, which is interior-mutable, so writes through
    // a `&`-derived pointer are sound. The type encodes the only validity
    // precondition, so `safe fn` discharges the link-time proof.
    // `ref`/`deref` are inlined in Rust above; only the cold last-ref
    // `destroy` path crosses FFI. `*const` + `unsafe`: it frees the
    // allocation backing the pointer.
    pub fn Bun__WTFStringImpl__destroy(this: *const WTFStringImplStruct);
    safe fn WTFStringImpl__isThreadIsolated(this: &WTFStringImplStruct) -> bool;
    safe fn WTFStringImpl__isThreadShareable(this: &WTFStringImplStruct) -> bool;
    safe fn Bun__WTFStringImpl__ensureHash(this: &WTFStringImplStruct);
    safe fn WTFStringImpl__hash(this: &WTFStringImplStruct) -> u32;
    safe fn WTFStringImpl__borrowsCharacters(this: &WTFStringImplStruct) -> bool;
}

#[cfg(test)]
mod wtf_string_impl_tests {
    use super::{WTFStringImplPtr, WTFStringImplStruct};
    use core::cell::Cell;
    use core::sync::atomic::{AtomicU64, Ordering};

    const STATIC: u32 = WTFStringImplStruct::S_REF_COUNT_FLAG_IS_STATIC_STRING;
    const ONE: u32 = WTFStringImplStruct::S_REF_COUNT_INCREMENT;
    const ATOM: u32 = WTFStringImplStruct::S_HASH_FLAG_STRING_KIND_IS_ATOM;
    const SYMBOL: u32 = WTFStringImplStruct::S_HASH_FLAG_STRING_KIND_IS_SYMBOL;

    thread_local! {
        /// The state of the string that the `deref()` of this thread handed to `destroy`.
        static STATE_AT_DESTROY: Cell<Option<u64>> = const { Cell::new(None) };
    }

    /// The C++ side is not linked into the tests of this crate. This stands in for it and records the call.
    #[unsafe(no_mangle)]
    extern "C" fn Bun__WTFStringImpl__destroy(this: *const WTFStringImplStruct) {
        // SAFETY: `deref()` passes the string it was called on, and the test owns that string.
        let state = unsafe { (*this).m_state.load(Ordering::Relaxed) };
        STATE_AT_DESTROY.set(Some(state));
    }

    fn state_of(ref_count: u32, hash_and_flags: u32) -> u64 {
        u64::from(ref_count) << 32 | u64::from(hash_and_flags)
    }

    fn string_with(state: u64) -> WTFStringImplStruct {
        WTFStringImplStruct {
            m_state: AtomicU64::new(state),
            m_ptr: WTFStringImplPtr {
                latin1: core::ptr::null(),
            },
            m_length: 0,
        }
    }

    /// The state that `deref()` leaves in a string with this state, and the state that `destroy` saw if it was called.
    fn deref(state: u64) -> (u64, Option<u64>) {
        let string = string_with(state);
        STATE_AT_DESTROY.set(None);
        string.deref();
        (
            string.m_state.load(Ordering::Relaxed),
            STATE_AT_DESTROY.take(),
        )
    }

    #[test]
    fn a_static_string_is_not_counted() {
        for count in [STATIC, STATIC + ONE, STATIC + 3 * ONE] {
            for kind in [0, ATOM, SYMBOL] {
                let state = state_of(count, kind);
                let string = string_with(state);
                string.r#ref();
                assert_eq!(string.m_state.load(Ordering::Relaxed), state);
                assert_eq!(deref(state), (state, None));
            }
        }
    }

    #[test]
    fn the_only_reference_is_counted_down_for_an_atom_or_a_symbol() {
        let hash_and_flags = WTFStringImplStruct::S_HASH_FLAG_8BIT_BUFFER | 0x1234 << 8;
        // No table holds the string, so nobody else can get a reference: it is destroyed with its count as it is.
        let plain = state_of(ONE, hash_and_flags);
        assert_eq!(deref(plain), (plain, Some(plain)));
        // A table can give out a reference to an atom or a symbol until the count is zero.
        for kind in [ATOM, SYMBOL] {
            let dying = state_of(0, hash_and_flags | kind);
            assert_eq!(
                deref(state_of(ONE, hash_and_flags | kind)),
                (dying, Some(dying))
            );
        }
        // Another reference is left: counted down, and not destroyed.
        for kind in [0, ATOM, SYMBOL] {
            assert_eq!(
                deref(state_of(2 * ONE, hash_and_flags | kind)),
                (state_of(ONE, hash_and_flags | kind), None)
            );
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Slice-in-buffer helpers
// ──────────────────────────────────────────────────────────────────────────

pub fn is_slice_in_buffer_t<T>(slice: &[T], buffer: &[T]) -> bool {
    let slice_ptr = slice.as_ptr() as usize;
    let buffer_ptr = buffer.as_ptr() as usize;
    buffer_ptr <= slice_ptr
        && (slice_ptr + std::mem::size_of_val(slice))
            <= (buffer_ptr + std::mem::size_of_val(buffer))
}

/// Checks if a slice's pointer is contained within another slice.
/// If you need to make this generic, use `is_slice_in_buffer_t`.
pub fn is_slice_in_buffer(slice: &[u8], buffer: &[u8]) -> bool {
    is_slice_in_buffer_t::<u8>(slice, buffer)
}

/// Returns `[offset, len]` if `slice` lies within `buffer`, else `None`.
pub fn range_of_slice_in_buffer(slice: &[u8], buffer: &[u8]) -> Option<[u32; 2]> {
    if !is_slice_in_buffer(slice, buffer) {
        return None;
    }
    let r = [
        (slice.as_ptr() as usize).saturating_sub(buffer.as_ptr() as usize) as u32,
        slice.len() as u32,
    ];
    debug_assert_eq!(slice, &buffer[r[0] as usize..][..r[1] as usize]);
    Some(r)
}

/// Zeros
/// `bytes` in a way the optimizer cannot elide. `fill` on bytes is a bulk
/// `write_bytes` (lowers to `memset`) instead of a per-byte volatile loop so
/// debug builds don't pay O(len) iteration overhead — the SSLConfig leak test
/// secure-zeros ~300 MiB of cert material across 1200 iterations and the
/// per-byte loop alone took ~3 s in debug. `black_box` on the pointer after
/// the memset forces the compiler to assume the zeroed region is observed,
/// preventing dead-store elimination in release builds.
#[inline]
pub fn secure_zero(bytes: &mut [u8]) {
    bytes.fill(0);
    // Treat the pointer as escaped so the preceding stores cannot be eliminated.
    core::hint::black_box(bytes.as_mut_ptr());
    core::sync::atomic::compiler_fence(core::sync::atomic::Ordering::SeqCst);
}

/// [`secure_zero`] for memory that can be uninitialized.
#[inline]
pub fn secure_zero_uninit<T>(buf: &mut [MaybeUninit<T>]) {
    // An empty slice has a dangling pointer, which makes `memset` slow.
    if buf.is_empty() {
        return;
    }
    // SAFETY: any bytes make a `MaybeUninit`.
    unsafe { buf.as_mut_ptr().write_bytes(0, buf.len()) };
    core::hint::black_box(buf.as_mut_ptr());
    core::sync::atomic::compiler_fence(core::sync::atomic::Ordering::SeqCst);
}

/// Memory is typically not decommitted immediately when freed. Sensitive
/// information kept in memory can be read until the OS decommits it or the
/// allocator reuses it. Zero it before dropping.
///
/// Uses [`secure_zero`] so the zeroing cannot be elided by the optimizer.
pub fn free_sensitive(mut slice: Box<[u8]>) {
    secure_zero(&mut slice);
    drop(slice);
}

// ──────────────────────────────────────────────────────────────────────────
// IndexType — `packed struct(u32) { index: u31, is_overflow: bool = false }`
// Bits 0..=30 = index, bit 31 = is_overflow.
// ──────────────────────────────────────────────────────────────────────────

#[repr(transparent)]
#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub struct IndexType(u32);

impl IndexType {
    #[inline]
    const fn new(index: u32, is_overflow: bool) -> Self {
        Self((index & 0x7FFF_FFFF) | ((is_overflow as u32) << 31))
    }
    #[inline]
    const fn index(self) -> u32 {
        self.0 & 0x7FFF_FFFF
    }
    #[inline]
    const fn is_overflow(self) -> bool {
        (self.0 >> 31) != 0
    }
}

const NOT_FOUND: IndexType = IndexType::new(u32::MAX >> 1, false); // maxInt(u31)
const UNASSIGNED: IndexType = IndexType::new((u32::MAX >> 1) - 1, false); // maxInt(u31) - 1

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ItemStatus {
    Unknown,
    Exists,
    NotFound,
}

// ──────────────────────────────────────────────────────────────────────────
// BSSList / BSSStringList / BSSMapInner — real method bodies follow below.
// Per-monomorphization statics are emitted at the declare site via the
// `bss_list!` / `bss_string_list!` / `bss_map_inner!` macros.
// ──────────────────────────────────────────────────────────────────────────

// ──────────────────────────────────────────────────────────────────────────
// `allocators` namespace shim
//
// Downstream crates use the `bun_alloc::allocators` path
// (`use bun_alloc::allocators;`). Re-export the crate root
// so `allocators::IndexType`, `allocators::BSSMapInner`, etc. resolve without
// rewriting every callsite.
// ──────────────────────────────────────────────────────────────────────────
pub mod allocators {
    pub use super::*;
}

// ──────────────────────────────────────────────────────────────────────────
// Per-monomorphization singleton macros
//
// Each instantiation needs its own singleton. Rust forbids
// generic statics, so the storage is emitted at the *declare site* instead:
//
//   bss_string_list! { pub dirname_store: 4096, 129 }
//   // → pub fn dirname_store() -> &'static BSSStringList<4096,129>
// ──────────────────────────────────────────────────────────────────────────

/// Emit a process-lifetime singleton accessor. Storage is one `AtomicPtr` per declare site, set on the first call.
#[macro_export]
macro_rules! bss_singleton {
    // For a type with `fn init() -> &'static Self`.
    ($(#[$m:meta])* $vis:vis fn $name:ident() -> &'static $ty:ty) => {
        $(#[$m])*
        #[inline(always)]
        $vis fn $name() -> &'static $ty
        where
            $ty: Sync,
        {
            $crate::bss_singleton!(fn $name() -> $ty = {
                let value: &'static $ty = <$ty>::init();
                ::core::ptr::from_ref(value).cast_mut()
            });
            // SAFETY: the pointer comes from a `&'static`.
            unsafe { &*$name() }
        }
    };
    ($(#[$m:meta])* $vis:vis fn $name:ident() -> $ty:ty = $init:expr) => {
        $(#[$m])*
        #[inline(always)]
        $vis fn $name() -> *mut $ty {
            // Store an 8-byte heap pointer and allocate on first call
            // (heap, process-lifetime).
            //
            // Hot path: this accessor is hit per-append/get from the resolver
            // (`DirnameStore::append`, `EntriesMap::get`, …).
            // Open-code the double-checked-init so the post-init path is one
            // Acquire load + null-test inlined into every caller.
            static STORAGE: ::core::sync::atomic::AtomicPtr<$ty> =
                ::core::sync::atomic::AtomicPtr::new(::core::ptr::null_mut());
            let p = STORAGE.load(::core::sync::atomic::Ordering::Acquire);
            if !p.is_null() {
                return p;
            }
            // Cold path: first access. `#[cold]` + `#[inline(never)]` keeps
            // the mmap/init code out of the hot icache line and lets lld
            // group it with this module rather than `std::sys::sync`.
            #[cold]
            #[inline(never)]
            fn slow() -> *mut $ty {
                let p: *mut $ty = $init;
                // Race: two threads may both reach here. The mmap'd region is
                // process-lifetime and never freed, so the loser is leaked
                // (≤ one per declare site, which in practice is single-threaded
                // — `FileSystem::init` runs once on the main thread). The CAS
                // is the publication barrier.
                match STORAGE.compare_exchange(
                    ::core::ptr::null_mut(),
                    p,
                    ::core::sync::atomic::Ordering::AcqRel,
                    ::core::sync::atomic::Ordering::Acquire,
                ) {
                    Ok(_) => p,
                    Err(winner) => winner,
                }
            }
            slow()
        }
    };
}

/// Heap-allocate a fresh `T` via mimalloc and run its in-place `init_at` initializer.
///
/// The once-guard is the *caller's* responsibility; use the `bss_*!` macros
/// for the canonical per-monomorphization singleton.
#[doc(hidden)] // Public only for the `bss_singleton!` macro expansion in dependent crates.
#[inline]
pub fn bss_heap_init<T>(init_at: unsafe fn(*mut T)) -> NonNull<T> {
    let ptr = bss_lazy_bytes(size_of::<T>(), core::mem::align_of::<T>()).cast::<T>();
    // SAFETY: ptr is a fresh, exclusively-owned, properly-aligned, all-zeros-on-read
    // allocation; lives for process lifetime (singleton; never freed/unmapped).
    // `init_at` is therefore free to skip writing any field whose
    // all-zeros bit pattern is already a valid initial value (e.g. `OverflowList`'s
    // 32 KiB `[Option<Box<_>>; 4096]` array — `None` is the null niche).
    unsafe { init_at(ptr.as_ptr()) };
    ptr
}

/// Reserve `size` bytes of demand-zero-faulted, process-lifetime storage.
///
/// On unix this carves a sub-range out of a single process-wide
/// `mmap(MAP_PRIVATE|MAP_ANONYMOUS|MAP_NORESERVE)` arena: pages are not
/// committed until first written to, so a 532 KiB `BSSStringList` backing
/// buffer that only ever sees a handful of filenames touches one or two pages
/// instead of all 130. On Windows this falls back to `mi_zalloc_aligned`
/// (eager commit, but still all-zeros so callers may rely on that uniformly).
///
/// The mapping is **never freed** — these are `.bss`-semantics
/// singletons. Do not call from code paths that need to release the storage.
///
/// **Coalesced arena.** An earlier version
/// `mmap`ed each one separately, costing 6 `mmap` syscalls + 6 VMAs on the
/// `bun run <npm-script>` path (≈2 MiB total across `entry_store_backing`,
/// `dirname_store_backing`, `hash_map_instance`, …) before any user code
/// runs. We instead bump-allocate every request out of one lazily-mapped
/// [`BSS_ARENA_SIZE`] region, restoring the single-VMA `.bss` locality and
/// dropping the syscall count to 1. Requests that overflow the arena (none
/// today; the headroom is ~2×) fall through to a dedicated `mmap`.
///
/// Returned pointer is `align`-aligned (`align ≤ 4096`).
#[doc(hidden)]
#[inline]
pub(crate) fn bss_lazy_bytes(size: usize, align: usize) -> NonNull<u8> {
    debug_assert!(size > 0);
    #[cfg(unix)]
    let ptr = {
        debug_assert!(align <= 4096 && align.is_power_of_two());
        bss_arena_bump(size, align)
    };
    #[cfg(not(unix))]
    let ptr = {
        // Windows: `VirtualAlloc(MEM_RESERVE)`-only would require commit-on-touch
        // plumbing through a guard-page handler. The largest singleton is ~1.3 MiB
        // and Windows already faults `.bss` eagerly per-page on first write anyway,
        // so the simpler eager allocation is kept. Use `mi_zalloc_aligned` (not
        // `mi_malloc`) so callers can uniformly rely on all-zeros — `init_at`
        // bodies skip writing zero-valued fields.
        mimalloc::patient::mi_zalloc_aligned(size, align).cast::<u8>()
    };
    NonNull::new(ptr).unwrap_or_else(|| out_of_memory())
}

/// Size of the shared demand-zero arena backing every `bss_*!` singleton on
/// unix. Sum of all live monomorphizations on the `bun run` path is ≈2 MiB
/// (`entry_store_backing` 1,216,560 B + `dirname_store_backing` 528,384 B +
/// `hash_map_instance` 212,992 B + slice/key buffers); 4 MiB leaves ~2×
/// headroom. `MAP_NORESERVE` means the unused tail costs only address space.
#[cfg(unix)]
const BSS_ARENA_SIZE: usize = 4 * 1024 * 1024;

/// Bump-allocate `size` bytes at `align` out of the process-wide `.bss` arena,
/// mapping it on first call. Returns a pointer into a `MAP_ANONYMOUS|MAP_NORESERVE`
/// region (zero-on-read, demand-faulted). Falls back to a dedicated `mmap` if
/// the arena is exhausted. Never returns null.
#[cfg(unix)]
fn bss_arena_bump(size: usize, align: usize) -> *mut u8 {
    use core::sync::atomic::{AtomicPtr, AtomicUsize, Ordering};

    static BASE: AtomicPtr<u8> = AtomicPtr::new(core::ptr::null_mut());
    static CURSOR: AtomicUsize = AtomicUsize::new(0);

    // Resolve the arena base. Fast path is one Acquire load; the cold path
    // maps the 4 MiB region once and publishes via CAS. A losing racer's
    // mapping is leaked (≤ one per process; `MAP_NORESERVE` so it costs no
    // committed memory) — same race policy as `bss_singleton!`.
    let mut base = BASE.load(Ordering::Acquire);
    if base.is_null() {
        #[cold]
        #[inline(never)]
        fn map_arena() -> *mut u8 {
            bss_mmap_noreserve(BSS_ARENA_SIZE)
        }
        let fresh = map_arena();
        base = match BASE.compare_exchange(
            core::ptr::null_mut(),
            fresh,
            Ordering::AcqRel,
            Ordering::Acquire,
        ) {
            Ok(_) => fresh,
            Err(winner) => winner, // leak `fresh` (untouched MAP_NORESERVE)
        };
    }

    // Bump the cursor: round up to `align`, reserve `size`. CAS loop because
    // alignment padding makes the increment input-dependent. Contention is
    // ~nil (called a handful of times per process); the loop is for correctness, not throughput.
    let mut cur = CURSOR.load(Ordering::Relaxed);
    loop {
        let aligned = (cur + align - 1) & !(align - 1);
        let next = aligned + size;
        if next > BSS_ARENA_SIZE {
            // Overflow — shouldn't happen with today's singletons (see
            // `BSS_ARENA_SIZE`); satisfy with a dedicated mapping so the
            // caller's lazy-fault contract still holds.
            return bss_mmap_noreserve(size);
        }
        match CURSOR.compare_exchange_weak(cur, next, Ordering::AcqRel, Ordering::Relaxed) {
            // SAFETY: `aligned + size <= BSS_ARENA_SIZE`; `base` spans
            // `[0, BSS_ARENA_SIZE)` from a single `mmap`, so the offset is
            // in-bounds of that allocation.
            Ok(_) => return unsafe { base.add(aligned) },
            Err(observed) => cur = observed,
        }
    }
}

/// One `mmap(MAP_PRIVATE|MAP_ANONYMOUS|MAP_NORESERVE)` of `len` RW bytes.
/// Aborts on `MAP_FAILED`. Returned pointer is page-aligned and the region
/// reads as all-zeros until written.
#[cfg(unix)]
#[inline]
fn bss_mmap_noreserve(len: usize) -> *mut u8 {
    // SAFETY: `MAP_ANONYMOUS` ignores fd/offset; `len` is non-zero; on success
    // the region is owned exclusively by this process and zero-filled on first
    // touch.
    // `MAP_NORESERVE` is Linux-specific (skip swap reservation for overcommit).
    // macOS has no equivalent (always overcommits); FreeBSD removed the flag
    // in 11 (it was always a no-op there). Only set it where it exists.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    const MAP_FLAGS: libc::c_int = libc::MAP_PRIVATE | libc::MAP_ANONYMOUS | libc::MAP_NORESERVE;
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    const MAP_FLAGS: libc::c_int = libc::MAP_PRIVATE | libc::MAP_ANONYMOUS;
    // SAFETY: anonymous private mapping — fd/offset ignored, `len` is non-zero
    // (callers pass `size_of` of a non-ZST); failure handled below.
    let p = unsafe {
        libc::mmap(
            core::ptr::null_mut(),
            len,
            libc::PROT_READ | libc::PROT_WRITE,
            MAP_FLAGS,
            -1,
            0,
        )
    };
    if p == libc::MAP_FAILED {
        crate::out_of_memory();
    }
    // Under THP `enabled=always` the first write to each 2 MiB stretch would
    // fault a whole huge page, turning this demand-faulted arena into ~4 MiB of
    // RSS. Per-VMA opt-out (not `PR_SET_THP_DISABLE`, which children inherit).
    // SAFETY: `p..p+len` is the mapping created above.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    unsafe {
        libc::madvise(p, len, libc::MADV_NOHUGEPAGE);
    }
    // LSan only scans data/BSS, stacks, and malloc-tracked heap for live
    // pointers. This anonymous mapping is none of those, so any `Box`/`Vec`
    // whose owning pointer lives inside a `bss_*!` singleton (e.g. the
    // resolver's `EntriesOption` cache) is reported as a leak — which then
    // forces every subprocess to spend ~5s in llvm-symbolizer matching the
    // suppression. Register the mapping as a root region so LSan walks it.
    #[cfg(bun_asan)]
    {
        unsafe extern "C" {
            safe fn __lsan_register_root_region(ptr: *const core::ffi::c_void, size: usize);
        }
        __lsan_register_root_region(p.cast(), len);
    }
    p.cast::<u8>()
}

/// Reserve a `Header` followed by `count` elements of `T`. See [`bss_lazy_bytes`].
fn bss_lazy_slice<Header, T>(
    count: usize,
) -> (
    &'static mut MaybeUninit<Header>,
    &'static mut [MaybeUninit<T>],
) {
    const { assert!(align_of::<Header>() <= 4096 && align_of::<T>() <= 4096) };
    let (layout, offset) = Layout::array::<T>(count)
        .and_then(|items| Layout::new::<Header>().extend(items))
        .expect("OOM");
    let p = bss_lazy_bytes(layout.size(), layout.align());
    // SAFETY: `p` is a fresh allocation of `layout` that has no other reference and is never freed.
    unsafe {
        let items = core::slice::from_raw_parts_mut(p.add(offset).cast().as_ptr(), count);
        (p.cast().as_mut(), items)
    }
}

/// Declare a `BSSList<T, COUNT>` singleton accessor.
#[macro_export]
macro_rules! bss_list {
    ($(#[$m:meta])* $vis:vis $name:ident : $value_ty:ty, $count:expr) => {
        $crate::bss_singleton!($(#[$m])* $vis fn $name() -> &'static $crate::BSSList<$value_ty, { $count }>);
    };
}

/// Declare a `BSSStringList<COUNT, ITEM_LENGTH>` singleton accessor.
#[macro_export]
macro_rules! bss_string_list {
    ($(#[$m:meta])* $vis:vis $name:ident : $count:expr, $item_len:expr) => {
        $crate::bss_singleton!($(#[$m])* $vis fn $name() -> &'static $crate::BSSStringList<{ $count }, { $item_len }>);
    };
}

/// Declare a `BSSMapInner<T, COUNT, RM_SLASH>` singleton accessor.
#[macro_export]
macro_rules! bss_map_inner {
    ($(#[$m:meta])* $vis:vis $name:ident : $value_ty:ty, $count:expr, $rm_slash:expr) => {
        $crate::bss_singleton!($(#[$m])* $vis fn $name() -> $crate::BSSMapInner<$value_ty, { $count }, { $rm_slash }> =
            $crate::bss_heap_init($crate::BSSMapInner::init_at).as_ptr());
    };
}

// Compile-time smoke test for the declare-site macros (no runtime cost; the
// statics live in BSS and the accessors are dead-stripped if unused).
mod __bss_macro_smoke {
    crate::bss_list! { _l  : u32, 4 }
    crate::bss_string_list! { _sl : 4, 8 }
    crate::bss_map_inner! { _mi : u32, 4, true }
}

pub mod heap_breakdown;

// ──────────────────────────────────────────────────────────────────────────
// IndexMap / Result
// (`IndexType`, `ItemStatus`, `NOT_FOUND`, `UNASSIGNED` defined above.)
// ──────────────────────────────────────────────────────────────────────────

type HashKeyType = u64;

/// Identity hash on a u64 key. Keys here are already
/// `bun_wyhash` outputs, so rehashing with std's SipHash just costs cycles.
#[derive(Default, Clone, Copy)]
pub struct IdentityU64Hasher(u64);
impl core::hash::Hasher for IdentityU64Hasher {
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        self.0 = bun_wyhash::hash_with_seed(self.0, bytes);
    }
    #[inline]
    fn write_u64(&mut self, n: u64) {
        self.0 = n;
    }
    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }
}
type IndexMapHasher = core::hash::BuildHasherDefault<IdentityU64Hasher>;

pub type IndexMap = HashMap<HashKeyType, IndexType, IndexMapHasher>;

#[derive(Clone, Copy)]
pub struct Result {
    pub hash: HashKeyType,
    pub index: IndexType,
    pub status: ItemStatus,
}

impl Result {
    pub fn has_checked_if_exists(&self) -> bool {
        self.index.index() != UNASSIGNED.index()
    }
}

// ──────────────────────────────────────────────────────────────────────────
// OverflowList<ValueType, COUNT>
// ──────────────────────────────────────────────────────────────────────────

// Const-generic arithmetic (deriving COUNT from another const param) requires
// `feature(generic_const_exprs)` on stable Rust, so COUNT is pinned per instantiation site.

const OVERFLOW_MAX_BLOCKS: usize = 4096;

/// The all-zeros bit pattern is an empty list.
struct OverflowList<ValueType, const COUNT: usize> {
    // Only the first `count` items are initialized; writes are raw (no drop glue).
    ptrs: [Option<Box<MaybeUninit<[ValueType; COUNT]>>>; OVERFLOW_MAX_BLOCKS],
    count: u32,
}

impl<ValueType, const COUNT: usize> OverflowList<ValueType, COUNT> {
    #[inline]
    fn len(&self) -> u32 {
        self.count
    }

    #[inline]
    fn append(&mut self, value: ValueType) -> core::result::Result<&mut ValueType, AllocError> {
        let idx = self.count as usize;
        let block = self.ptrs.get_mut(idx / COUNT).ok_or(AllocError)?;
        let items: &mut [_; COUNT] = (**block.get_or_insert_with(Box::new_uninit)).as_mut();
        self.count += 1;
        Ok(items[idx % COUNT].write(value))
    }

    #[inline]
    fn at_index_mut(&mut self, index: IndexType) -> &mut ValueType {
        let idx = index.index() as usize;
        debug_assert!(index.is_overflow());
        debug_assert!(idx < self.count as usize);

        // SAFETY: `idx < count` ⇒ `append` allocated the block and initialized the slot.
        unsafe {
            let block = self.ptrs.get_unchecked_mut(idx / COUNT).as_deref_mut();
            let items: &mut [_; COUNT] = block.unwrap_unchecked().as_mut();
            items[idx % COUNT].assume_init_mut()
        }
    }
}

/// The unused slots of an append-only store: the backing buffer, then up to `MAX_BLOCKS` heap blocks.
struct BSSSlots<ValueType: 'static, const BLOCK_SIZE: usize, const MAX_BLOCKS: usize> {
    unused: &'static mut [MaybeUninit<ValueType>],
    /// The newest heap block. LSan reaches the older ones through `prev`.
    head: BlockLink,
    block_count: usize,
}

struct BlockLink(Option<&'static BlockLink>);

#[repr(C)]
struct BSSBlock<ValueType, const BLOCK_SIZE: usize> {
    prev: BlockLink,
    data: [MaybeUninit<ValueType>; BLOCK_SIZE],
}

impl<ValueType, const BLOCK_SIZE: usize, const MAX_BLOCKS: usize>
    BSSSlots<ValueType, BLOCK_SIZE, MAX_BLOCKS>
{
    fn new(backing_buf: &'static mut [MaybeUninit<ValueType>]) -> Self {
        Self {
            unused: backing_buf,
            head: BlockLink(None),
            block_count: 0,
        }
    }

    fn reserve(&mut self) -> core::result::Result<&'static mut MaybeUninit<ValueType>, AllocError> {
        if self.unused.is_empty() {
            self.add_block();
        }
        self.unused.split_off_first_mut().ok_or(AllocError)
    }

    #[cold]
    fn add_block(&mut self) {
        if self.block_count == MAX_BLOCKS {
            return;
        }
        self.block_count += 1;
        let mut block = Box::<BSSBlock<ValueType, BLOCK_SIZE>>::new_uninit();
        // SAFETY: `data` is `MaybeUninit`, so `prev` is the only field that needs a value.
        let BSSBlock { prev, data } = Box::leak(unsafe {
            (&raw mut (*block.as_mut_ptr()).prev).write(BlockLink(self.head.0));
            block.assume_init()
        });
        self.head = BlockLink(Some(prev));
        self.unused = data;
    }
}

// ──────────────────────────────────────────────────────────────────────────
// BSSList<ValueType, _COUNT>
// ──────────────────────────────────────────────────────────────────────────

/// "Formerly-BSSList"
/// It's not actually BSS anymore.
///
/// We do keep a pointer to it globally, but because the data is not zero-initialized, it ends up
/// taking space in the object file. We don't want to spend 1-2 MB on these structs.
///
/// Const-generic arithmetic (`COUNT = _COUNT * 2`) and a per-monomorphization
/// raw mutable INSTANCE static are not expressible on stable Rust; callers
/// pin concrete `COUNT` constants per use-site.
pub struct BSSList<ValueType: 'static, const COUNT: usize /* = _COUNT * 2 */>(
    Mutex<BSSSlots<ValueType, BSS_LIST_CHUNK_SIZE, { usize::MAX }>>,
);

const BSS_LIST_CHUNK_SIZE: usize = 256;

/// The per-store overflow-block size is `count / 4`; this shared constant must
/// be >= the largest store's, i.e. the filename store's `8192 / 4`.
const BSS_OVERFLOW_BLOCK_SIZE: usize = 2048;

impl<ValueType, const COUNT: usize> BSSList<ValueType, COUNT> {
    /// Use `bss_list!` for the canonical singleton.
    pub fn init() -> &'static Self {
        // The backing buffer includes the first overflow block.
        let (this, backing_buf) = bss_lazy_slice(COUNT + BSS_LIST_CHUNK_SIZE);
        this.write(Self(Mutex::new(BSSSlots::new(backing_buf))))
    }

    /// Reserve a slot and return its uninitialized storage.
    #[inline(always)]
    pub fn append_uninit(
        &self,
    ) -> core::result::Result<&'static mut MaybeUninit<ValueType>, AllocError> {
        self.0.lock().reserve()
    }
}

// ──────────────────────────────────────────────────────────────────────────
// BSSStringList<_COUNT, _ITEM_LENGTH>
// ──────────────────────────────────────────────────────────────────────────

/// Append-only list.
/// Stores an initial count in .bss section of the object file.
/// Overflows to heap when count is exceeded.
///
/// Same const-generic-arithmetic and per-type-static caveats as `BSSList`.
pub struct BSSStringList<
    const COUNT: usize,       /* = _COUNT * 2 */
    const ITEM_LENGTH: usize, /* = _ITEM_LENGTH + 1 */
> {
    backing_buf_range: core::ops::Range<usize>,
    unused: Mutex<BSSStringListUnused>,
}

struct BSSStringListUnused {
    backing_buf: &'static mut [MaybeUninit<u8>],
    /// One slot per string: LSan finds heap strings through it.
    slice_buf: BSSSlots<&'static [u8], BSS_OVERFLOW_BLOCK_SIZE, { usize::MAX }>,
}

mod sealed {
    use super::BorrowedCursor;

    /// Byte sources accepted by the `append*` methods.
    pub trait BSSAppendable {
        /// Total byte length (excluding sentinel).
        fn total_len(&self) -> usize;
        fn write_to(&self, dst: BorrowedCursor<'_, u8>) -> std::io::Result<()>;
    }
}
use sealed::BSSAppendable;

impl BSSAppendable for &[u8] {
    fn total_len(&self) -> usize {
        self.len()
    }
    fn write_to(&self, mut dst: BorrowedCursor<'_, u8>) -> std::io::Result<()> {
        dst.write_all(self)
    }
}
impl BSSAppendable for &[&[u8]] {
    fn total_len(&self) -> usize {
        self.iter().map(|s| s.len()).sum()
    }
    fn write_to(&self, mut dst: BorrowedCursor<'_, u8>) -> std::io::Result<()> {
        self.iter().try_for_each(|val| dst.write_all(val))
    }
}
impl BSSAppendable for core::fmt::Arguments<'_> {
    fn total_len(&self) -> usize {
        fmt_count(*self)
    }
    fn write_to(&self, mut dst: BorrowedCursor<'_, u8>) -> std::io::Result<()> {
        dst.write_fmt(*self)
    }
}

impl<const COUNT: usize, const ITEM_LENGTH: usize> BSSStringList<COUNT, ITEM_LENGTH> {
    /// Use `bss_string_list!` for the canonical singleton.
    pub fn init() -> &'static Self {
        let (this, slice_buf) = bss_lazy_slice(COUNT);
        let (_, backing_buf) = bss_lazy_slice::<(), u8>(COUNT * ITEM_LENGTH);
        let addresses = backing_buf.as_ptr_range();
        this.write(Self {
            backing_buf_range: addresses.start.addr()..addresses.end.addr(),
            unused: Mutex::new(BSSStringListUnused {
                // The last two bytes are never used.
                backing_buf: &mut backing_buf[..COUNT * ITEM_LENGTH - 2],
                slice_buf: BSSSlots::new(slice_buf),
            }),
        })
    }

    fn exists(&self, value: &[u8]) -> bool {
        let p = value.as_ptr().addr();
        self.backing_buf_range.start <= p && p + value.len() <= self.backing_buf_range.end
    }

    /// `value` with the store's lifetime, if it already points into the store.
    pub fn as_interned(&self, value: &[u8]) -> Option<&'static [u8]> {
        if !self.exists(value) {
            return None;
        }
        // SAFETY: `exists` proved that `value` lies inside the backing buffer, which is never freed or
        // moved. A `&[u8]` into it comes from `append_with`, which does not write the bytes again.
        Some(unsafe { core::slice::from_raw_parts(value.as_ptr(), value.len()) })
    }

    /// Append `value`, returning a stable `&[u8]` over the freshly-reserved bytes.
    #[inline]
    pub fn append<A: BSSAppendable>(
        &self,
        value: &A,
    ) -> core::result::Result<&'static [u8], AllocError> {
        self.append_with(value, |_| {})
    }

    /// Append `value` lowercased ASCII-wise.
    pub fn append_lower_case(
        &self,
        value: &[u8],
    ) -> core::result::Result<&'static [u8], AllocError> {
        self.append_with(&value, <[u8]>::make_ascii_lowercase)
    }

    /// Append `value` and a NUL. `edit` changes the copy before it is shared.
    #[inline]
    fn append_with<A: BSSAppendable>(
        &self,
        value: &A,
        edit: impl FnOnce(&mut [u8]),
    ) -> core::result::Result<&'static [u8], AllocError> {
        let len = value.total_len();

        let mut unused = self.unused.lock();
        let reserved = unused.backing_buf.split_off_mut(..len + 1);
        let slot = unused.slice_buf.reserve()?;
        drop(unused);

        let reserved = match reserved {
            Some(reserved) => reserved,
            None => Box::leak(Box::try_new_uninit_slice(len + 1).map_err(|_| AllocError)?),
        };
        reserved[len].write(0);
        let mut bytes = BorrowedBuf::from(&mut reserved[..len]);
        value.write_to(bytes.unfilled()).expect("counted length");
        let bytes = bytes.into_filled_mut();
        edit(bytes);
        Ok(*slot.write(bytes))
    }
}

// ──────────────────────────────────────────────────────────────────────────
// BSSMapInner<ValueType, COUNT, REMOVE_TRAILING_SLASHES>
// ──────────────────────────────────────────────────────────────────────────

pub struct BSSMapInner<ValueType, const COUNT: usize, const REMOVE_TRAILING_SLASHES: bool> {
    pub(crate) index: IndexMap,
    overflow_list: OverflowList<ValueType, BSS_OVERFLOW_BLOCK_SIZE>,
    mutex: Mutex<()>,
    // Only `[0..backing_buf_used]` is initialized.
    backing_buf: [MaybeUninit<ValueType>; COUNT],
    backing_buf_used: u16,
}

impl<ValueType, const COUNT: usize, const REMOVE_TRAILING_SLASHES: bool>
    BSSMapInner<ValueType, COUNT, REMOVE_TRAILING_SLASHES>
{
    const MAX_INDEX: usize = COUNT - 1;

    /// In-place field initialization into uninitialized storage.
    ///
    /// SAFETY: `slot` must point to writable, properly-aligned, all-zeros
    /// storage of `size_of::<Self>()` bytes that lives for `'static`.
    /// `backing_buf` is intentionally left uninitialized; only `[0..used]` is read.
    pub unsafe fn init_at(slot: *mut Self) {
        // SAFETY: caller contract — `slot` is a valid, exclusive, aligned
        // `*mut Self` in all-zeros storage from `bss_heap_init`, where `overflow_list` is empty.
        unsafe {
            addr_of_mut!((*slot).mutex).write(Mutex::new(()));
            addr_of_mut!((*slot).index).write(IndexMap::default());
            addr_of_mut!((*slot).backing_buf_used).write(0);
        }
    }

    // With `IndexMap = HashMap`, Drop frees it; singleton Box drop frees instance.

    /// Normalize `denormalized_key` per `REMOVE_TRAILING_SLASHES` and hash it.
    /// Shared prelude of `get_or_put` / `get` / `remove`; the trimmed slice itself
    /// is never needed by callers, only the hash. `#[inline(always)]` + the
    /// const-generic branch fold to identical codegen at each monomorphization.
    #[inline(always)]
    fn key_hash(denormalized_key: &[u8]) -> u64 {
        let key = if REMOVE_TRAILING_SLASHES {
            trim_right(denormalized_key, SEP_STR.as_bytes())
        } else {
            denormalized_key
        };
        bun_wyhash::hash(key)
    }

    pub fn get_or_put(&mut self, denormalized_key: &[u8]) -> Result {
        let _key = Self::key_hash(denormalized_key);

        let _guard = self.mutex.lock();
        match self.index.entry(_key) {
            std::collections::hash_map::Entry::Occupied(e) => {
                let v = *e.get();
                Result {
                    hash: _key,
                    index: v,
                    status: match v.index() {
                        i if i == NOT_FOUND.index() => ItemStatus::NotFound,
                        i if i == UNASSIGNED.index() => ItemStatus::Unknown,
                        _ => ItemStatus::Exists,
                    },
                }
            }
            std::collections::hash_map::Entry::Vacant(e) => {
                e.insert(UNASSIGNED);
                Result {
                    hash: _key,
                    index: UNASSIGNED,
                    status: ItemStatus::Unknown,
                }
            }
        }
    }

    pub fn get(&mut self, denormalized_key: &[u8]) -> Option<&mut ValueType> {
        let _key = Self::key_hash(denormalized_key);
        // Hold the lock across `slot_at` —
        // a concurrent `put()` could otherwise mutate `overflow_list`/`backing_buf` while
        // we dereference `index`.
        let _guard = self.mutex.lock();
        let index = self.index.get(&_key).copied()?;
        Self::slot_at(&mut self.overflow_list, &mut self.backing_buf, index)
    }

    pub fn mark_not_found(&mut self, result: Result) {
        let _guard = self.mutex.lock();
        self.index.insert(result.hash, NOT_FOUND);
    }

    pub fn at_index(&mut self, index: IndexType) -> Option<&mut ValueType> {
        Self::slot_at(&mut self.overflow_list, &mut self.backing_buf, index)
    }

    /// `at_index` on the two fields it reads, for a caller that holds the guard of `mutex`.
    fn slot_at<'a>(
        overflow_list: &'a mut OverflowList<ValueType, BSS_OVERFLOW_BLOCK_SIZE>,
        backing_buf: &'a mut [MaybeUninit<ValueType>; COUNT],
        index: IndexType,
    ) -> Option<&'a mut ValueType> {
        if index.index() == NOT_FOUND.index() || index.index() == UNASSIGNED.index() {
            return None;
        }

        if index.is_overflow() {
            Some(overflow_list.at_index_mut(index))
        } else {
            // SAFETY: a non-sentinel, non-overflow index was assigned by `put`, which
            // initialized this slot via `.write()`.
            Some(unsafe { backing_buf[index.index() as usize].assume_init_mut() })
        }
    }

    /// Gives the key a new slot. Slots are never freed, and one that it had keeps its value.
    pub fn put(
        &mut self,
        result: &mut Result,
        value: ValueType,
    ) -> core::result::Result<&mut ValueType, AllocError> {
        let _guard = self.mutex.lock();

        // Insert into `index` only after the slot is materialized, so a
        // failed (fallible) `append` can't leave a dangling hash -> index entry.
        let (index, ret) = if self.backing_buf_used as usize > Self::MAX_INDEX {
            let index = IndexType::new(self.overflow_list.len(), true);
            (index, self.overflow_list.append(value)?)
        } else {
            let index = self.backing_buf_used;
            self.backing_buf_used += 1;
            let slot = self.backing_buf[index as usize].write(value);
            (IndexType::new(index.into(), false), slot)
        };
        result.index = index;
        self.index.insert(result.hash, index);
        Ok(ret)
    }

    /// Gives the key a slot that `put` has made, for this key or for another.
    pub fn link(&mut self, result: &mut Result, index: IndexType) -> &mut ValueType {
        let _guard = self.mutex.lock();
        result.index = index;
        self.index.insert(result.hash, index);
        Self::slot_at(&mut self.overflow_list, &mut self.backing_buf, index).expect("made by put")
    }

    /// Returns true if the entry was removed.
    pub fn remove(&mut self, denormalized_key: &[u8]) -> bool {
        let _guard = self.mutex.lock();
        let _key = Self::key_hash(denormalized_key);
        self.index.remove(&_key).is_some()
    }
}

/// Pointer-sized index value: `None` is `NOT_FOUND`, `Some(None)` is `UNASSIGNED`.
type OnceSlot<ValueType> = Option<&'static Option<ValueType>>;

/// Like [`BSSMapInner`], but values are immutable after `put` and returned as `&'static`.
pub struct BSSOnceMap<ValueType: 'static, const COUNT: usize>(Mutex<BSSOnceMapInner<ValueType>>);

struct BSSOnceMapInner<ValueType: 'static> {
    index: HashMap<HashKeyType, OnceSlot<ValueType>, IndexMapHasher>,
    /// The slot that a key has lost, for the `put` of an equal value.
    removed: HashMap<HashKeyType, &'static Option<ValueType>, IndexMapHasher>,
    slots: BSSSlots<Option<ValueType>, BSS_OVERFLOW_BLOCK_SIZE, OVERFLOW_MAX_BLOCKS>,
}

/// The [`Result`] of a [`BSSOnceMap`].
pub struct OnceResult<ValueType: 'static> {
    hash: HashKeyType,
    slot: OnceSlot<ValueType>,
}

impl<ValueType> OnceResult<ValueType> {
    pub fn has_checked_if_exists(&self) -> bool {
        !matches!(self.slot, Some(None))
    }

    pub fn value(&self) -> Option<&'static ValueType> {
        self.slot?.as_ref()
    }
}

impl<ValueType, const COUNT: usize> BSSOnceMap<ValueType, COUNT> {
    pub fn init() -> &'static Self {
        let (this, backing_buf) = bss_lazy_slice(COUNT);
        this.write(Self(Mutex::new(BSSOnceMapInner {
            index: HashMap::default(),
            removed: HashMap::default(),
            slots: BSSSlots::new(backing_buf),
        })))
    }

    pub fn get_or_put(&self, denormalized_key: &[u8]) -> OnceResult<ValueType> {
        let hash = BSSMapInner::<ValueType, COUNT, true>::key_hash(denormalized_key);
        let slot = *self.0.lock().index.entry(hash).or_insert(Some(&None));
        OnceResult { hash, slot }
    }

    pub fn mark_not_found(&self, result: &OnceResult<ValueType>) {
        self.0.lock().index.insert(result.hash, None);
    }

    pub fn get(&self, denormalized_key: &[u8]) -> Option<&'static ValueType> {
        let hash = BSSMapInner::<ValueType, COUNT, true>::key_hash(denormalized_key);
        (*self.0.lock().index.get(&hash)?)?.as_ref()
    }

    /// The value that the key had when it was removed.
    pub fn removed_value(&self, result: &OnceResult<ValueType>) -> Option<&'static ValueType> {
        self.0.lock().removed.get(&result.hash)?.as_ref()
    }

    /// Returns the key's value if it has one and `!replace`. A key removed since `get_or_put` stays removed.
    /// A value that equals [`Self::removed_value`] takes no slot.
    pub fn put(
        &self,
        result: &OnceResult<ValueType>,
        value: ValueType,
        replace: bool,
    ) -> core::result::Result<&'static ValueType, AllocError>
    where
        ValueType: PartialEq,
    {
        let BSSOnceMapInner {
            index,
            removed,
            slots,
        } = &mut *self.0.lock();
        let entry = index.get_mut(&result.hash);
        if !replace && let Some(&mut Some(Some(existing))) = entry {
            return Ok(existing);
        }
        let value = Some(value);
        let slot = match removed.get(&result.hash) {
            Some(&slot) if *slot == value => slot,
            _ => &*slots.reserve()?.write(value),
        };
        match entry {
            Some(entry) => {
                *entry = Some(slot);
                removed.remove(&result.hash);
            }
            None => _ = removed.insert(result.hash, slot),
        }
        Ok(slot.as_ref().expect("holds a value"))
    }

    /// Returns true if the entry was removed.
    pub fn remove(&self, denormalized_key: &[u8]) -> bool {
        let hash = BSSMapInner::<ValueType, COUNT, true>::key_hash(denormalized_key);
        let BSSOnceMapInner { index, removed, .. } = &mut *self.0.lock();
        let lost = index.remove(&hash);
        if let Some(Some(slot @ Some(_))) = lost {
            removed.insert(hash, slot);
        }
        lost.is_some()
    }
}

// `GenericAllocator` / `Borrowed<A>` / `Nullable<A>` are dropped — they modelled
// an allocator-borrowing discipline (avoid double-free), which Rust's
// ownership already enforces.

// ──────────────────────────────────────────────────────────────────────────
// `basic` module selection
// ──────────────────────────────────────────────────────────────────────────

#[path = "basic.rs"]
pub mod basic;

/// Call before all of `room` is written. Memory that is new to the process takes a page fault for every page at the
/// first write, and one call that maps them all costs a third of that.
#[inline]
pub fn prefault<T>(room: &mut [core::mem::MaybeUninit<T>]) {
    #[cfg(target_os = "linux")]
    if size_of_val(room) >= 32 << 10 && !cfg!(miri) {
        populate(room.as_mut_ptr().cast(), size_of_val(room));
    }
    #[cfg(not(target_os = "linux"))]
    let _ = room;
}

#[cfg(target_os = "linux")]
#[inline(never)]
fn populate(start: *mut u8, size: usize) {
    use core::sync::atomic::{AtomicBool, Ordering};
    /// Linux has the advice since 5.14.
    static IS_REFUSED: AtomicBool = AtomicBool::new(false);
    if IS_REFUSED.load(Ordering::Relaxed) {
        return;
    }
    let before = start.align_offset(page_size());
    let pages = size.saturating_sub(before) / page_size() * page_size();
    let first = start.wrapping_add(before).cast();
    // SAFETY: the pages are inside the `size` bytes at `start`, and the call changes nothing that they hold.
    if unsafe { libc::madvise(first, pages, libc::MADV_POPULATE_WRITE) } != 0 {
        IS_REFUSED.store(true, Ordering::Relaxed);
    }
}
