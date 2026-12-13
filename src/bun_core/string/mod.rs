//! `bun_core::string` — `String` and friends.
//!
//! `String` is the FFI-compatible 6-variant tagged union shared with C++
//! (`BunString` in `src/jsc/bindings/BunString.cpp`). `EncodedSlice<'a>` is
//! the pointer-tagged borrowed view; `Utf8Bytes<'a>` is the borrowed-or-owned
//! UTF-8 byte slice.

pub use crate::w;

pub(crate) mod code_units;
#[path = "escapeRegExp.rs"]
pub mod escape_reg_exp;
#[path = "StringBuilder.rs"]
pub mod string_builder;
#[path = "StringJoiner.rs"]
pub mod string_joiner;

#[path = "MutableString.rs"]
pub mod mutable_string;
pub mod wtf;

// Canonical byte-oriented `Write` trait — re-exported by `bun_io::write`.
pub mod write;
pub use write::Write;

// SIMD-backed scanners over highway/simdutf FFI. Public as
// `bun_core::strings` (the alias in lib.rs); `immutable` is the module name.
#[path = "immutable.rs"]
pub mod immutable;
use crate::strings;

// Unicode ID-Start/ID-Continue two-stage tables.
// Pure data with no upward deps; hosted here so [`lexer`], [`mutable_string`],
// and [`immutable::unicode`] get full Unicode coverage without depending on
// `bun_js_parser`. `bun_js_parser::lexer::identifier` re-exports this module.
#[path = "identifier.rs"]
pub mod identifier;

use core::marker::PhantomData;
use core::sync::atomic::{AtomicUsize, Ordering};
pub use wtf::{SharedString, WTFStringImpl, WTFStringImplExt, WTFStringImplStruct};

// ──────────────────────────────────────────────────────────────────────────
// `String` — 6-variant tagged WTFString-or-EncodedSlice, 24 bytes on 64-bit.
//
// - `String`: OWNS one ref when WTF-backed. Not `Copy`. `Drop` = `deref()`,
//   `Clone` = `ref()`; for the `Static`/`Empty`/`Dead`/`OutOfMemory` tags
//   both are a tag compare and nothing else. Every +1
//   producer returns this —
//   including `extern "C"` declarations: a by-value `String` in an FFI
//   signature means ownership crosses (C++ `Bun::toStringRef` return, or a
//   Rust return that C++ `transferToWTFString()`s), exactly like `Box<T>`.
// - `&String` is the borrow. `StringView<'a>` is the by-value borrow (C++
//   `Bun::toString`/`toStringView` results, property-iterator names,
//   sub-slices of a WTF string).
// ──────────────────────────────────────────────────────────────────────────

/// Discriminant for [`String`]'s representation.
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Tag {
    /// No string: moved out, never set, or refused by a constructor (over
    /// [`String::max_length`], invalid input). Reaches JS as `ERR_STRING_TOO_LONG`.
    Dead = 0,
    WTFStringImpl = 1,
    EncodedSlice = 2,
    StaticEncodedSlice = 3,
    Empty = 4,
    /// No string: a constructor could not allocate it. Reaches JS as
    /// `ERR_MEMORY_ALLOCATION_FAILED`. [`String::is_dead`] covers this tag too.
    OutOfMemory = 5,
}

/// C-layout untagged union over [`String`]'s payload representations.
#[repr(C)]
#[derive(Clone, Copy)]
union StringImpl {
    encoded: EncodedSlice<'static>,
    wtf_string_impl: WTFStringImpl,
    // .StaticEncodedSlice aliases .encoded; .Dead/.Empty/.OutOfMemory are zero-width.
}

/// Known as `BunString` in C++. Not a Rust `enum`: C++ mutates `tag` and
/// `value` independently across FFI.
#[repr(C)]
pub struct String {
    tag: Tag,
    value: StringImpl,
}

// C++ mirror: `struct BunString { BunStringTag tag; BunStringImpl impl; }`
// (`headers-handwritten.h`); returned **by value** from every `BunString__*`
// FFI below, so size/align drift is silent ABI corruption.
crate::assert_ffi_layout!(String, 24, 8);
// FFI surface from `src/jsc/bindings/BunString.cpp`. Constructors return an
// owned +1 (declared `-> String`).
unsafe extern "C" {
    fn BunString__fromBytes(bytes: *const u8, len: usize) -> String;
    fn BunString__fromLatin1(bytes: *const u8, len: usize) -> String;
    fn BunString__fromUTF16(bytes: *const u16, len: usize) -> String;
    fn BunString__fromUTF16ToLatin1(bytes: *const u16, len: usize) -> String;
    safe fn BunString__fromLatin1Unitialized(len: usize) -> String;
    safe fn BunString__fromUTF16Unitialized(len: usize) -> String;
    // `&mut String` / `&String` are ABI-identical to the C++ `BunString*`
    // (thin non-null pointer to a `#[repr(C)]` struct, asserted by
    // `assert_ffi_layout!` above). C++ reads/writes only the `tag`/`value`
    // fields in place; the type encodes the sole pointer-validity precondition,
    // so `safe fn` discharges the link-time proof here.
    safe fn BunString__threadIsolatedCopy(this: &String) -> String;
    safe fn BunString__makeThreadShareable(this: &mut String);
    safe fn BunString__createSubstringSharingImpl(
        this: &String,
        offset: usize,
        length: usize,
    ) -> String;
    fn BunString__createAtom(bytes: *const u8, len: usize) -> String;
    fn BunString__tryCreateAtom(bytes: *const u8, len: usize) -> String;
    fn BunString__createStaticExternal(bytes: *const u8, len: usize, isLatin1: bool) -> String;
    fn BunString__createStaticExternalLatin1WithHash(
        bytes: *const u8,
        len: usize,
        hash: u32,
    ) -> String;
    fn BunString__createStaticExternalUTF16WithHash(
        units: *const u16,
        len: usize,
        hash: u32,
    ) -> String;
    fn BunString__createExternal(
        bytes: *const u8,
        len: usize,
        is_latin1: bool,
        ctx: *mut core::ffi::c_void,
        callback: Option<extern "C" fn(*mut core::ffi::c_void, *mut core::ffi::c_void, usize)>,
    ) -> String;
    fn BunString__createExternalGloballyAllocatedLatin1(bytes: *mut u8, len: usize) -> String;
    fn BunString__createExternalGloballyAllocatedUTF16(bytes: *mut u16, len: usize) -> String;
}

/// `ctx` is the reference passed into `create_external`; `buffer` is the
/// `[*]u8`/`[*]u16` storage; `len` is the character count.
///
/// C++ signature (`BunString.cpp` `BunString__createExternal`):
/// `void (*)(void*, void*, size_t)` — the third arg is `size_t`, **not**
/// `unsigned`. A `u32` here would truncate on 64-bit and (worse) shift the
/// stack/register layout for the callee on Win64 where `size_t` ≠ `unsigned`.
pub(crate) type ExternalStringImplFreeFunction<Ctx> =
    extern "C" fn(ctx: &Ctx, buffer: *mut core::ffi::c_void, len: usize);

impl String {
    pub const EMPTY: Self = Self {
        tag: Tag::Empty,
        value: StringImpl {
            encoded: EncodedSlice::EMPTY,
        },
    };
    pub const DEAD: Self = Self {
        tag: Tag::Dead,
        value: StringImpl {
            encoded: EncodedSlice::EMPTY,
        },
    };
    pub const OUT_OF_MEMORY: Self = Self {
        tag: Tag::OutOfMemory,
        value: StringImpl {
            encoded: EncodedSlice::EMPTY,
        },
    };

    #[inline]
    pub fn tag(&self) -> Tag {
        self.tag
    }

    /// Wrap `slice` under `tag`, erasing its lifetime. Only for [`Self::static_`] and for [`StringView`] and [`StringOrView`], which keep the lifetime.
    #[inline(always)]
    fn wrap(tag: Tag, slice: EncodedSlice<'_>) -> Self {
        Self {
            tag,
            value: StringImpl {
                encoded: slice.detach_lifetime(),
            },
        }
    }

    /// The active `EncodedSlice` variant; callers branch on `self.tag` first.
    #[inline(always)]
    fn encoded(&self) -> EncodedSlice<'_> {
        debug_assert!(matches!(
            self.tag,
            Tag::EncodedSlice | Tag::StaticEncodedSlice
        ));
        // SAFETY: `tag` is `EncodedSlice`/`StaticEncodedSlice` ⇒ `encoded` is
        // the active union field (`Copy` POD).
        unsafe { self.value.encoded }
    }

    /// Borrow the live `WTF::StringImpl`. Every caller branches on
    /// `self.tag == WTFStringImpl` first; centralising the union read +
    /// pointer deref here removes ~25 per-site `unsafe` blocks.
    #[inline(always)]
    fn as_wtf(&self) -> &WTFStringImplStruct {
        debug_assert_eq!(self.tag, Tag::WTFStringImpl);
        // SAFETY: `tag == WTFStringImpl` ⇒ `wtf_string_impl` is the active
        // union field and a non-null, live `*mut WTFStringImplStruct`
        // (refcount ≥ 1).
        unsafe { &*self.value.wtf_string_impl }
    }

    /// `'static` ASCII slice (no encoding tag, no scan); `to_utf8`/`into_utf8`
    /// borrow the bytes directly. Generic over `str`/`[u8]` so call sites may
    /// pass either `"lit"` or `b"lit"`.
    #[inline]
    pub fn static_<S: ?Sized + AsRef<[u8]>>(s: &'static S) -> Self {
        debug_assert!(s.as_ref().is_ascii());
        Self::wrap(Tag::StaticEncodedSlice, EncodedSlice::latin1(s.as_ref()))
    }
    /// `'static` UTF-8 of any content: ASCII is wrapped without copying, anything else is [`Self::clone_utf8`].
    pub fn from_static_bytes(bytes: &'static [u8]) -> Self {
        if !bytes.is_empty() && strings::is_all_ascii(bytes) {
            return Self::create_static_external(bytes);
        }
        Self::clone_utf8(bytes)
    }
    /// `clone_utf8(other)`, unless `other` is byte-equal to `self`, in which
    /// case another ref to `self`.
    #[inline]
    pub fn create_if_different(&self, other: &[u8]) -> Self {
        if self.eql_utf8(other) {
            return self.clone();
        }
        Self::clone_utf8(other)
    }

    /// Copies `s` into a fresh WTF::StringImpl.
    pub fn clone_utf8(s: &[u8]) -> Self {
        if s.is_empty() {
            return Self::EMPTY;
        }
        // BunString__fromBytes auto-detects all-ASCII → Latin1, else UTF-8.
        // SAFETY: s.as_ptr()/len describe a valid byte slice.
        unsafe { BunString__fromBytes(s.as_ptr(), s.len()) }
    }
    pub fn clone_latin1(s: &[u8]) -> Self {
        if s.is_empty() {
            return Self::EMPTY;
        }
        // SAFETY: s.as_ptr()/len describe a valid byte slice.
        unsafe { BunString__fromLatin1(s.as_ptr(), s.len()) }
    }
    /// Copies `s` into a fresh WTF::StringImpl; narrows to Latin-1 if all-ASCII.
    pub fn clone_utf16(s: &[u16]) -> Self {
        if s.is_empty() {
            return Self::EMPTY;
        }
        // A loop without an early exit is vectorized.
        let is_ascii = |block: &[u16]| block.iter().fold(0, |all, &unit| all | unit) < 0x80;
        // SAFETY: s.as_ptr()/len describe a valid u16 slice.
        unsafe {
            if s.chunks(64).all(is_ascii) {
                BunString__fromUTF16ToLatin1(s.as_ptr(), s.len())
            } else {
                BunString__fromUTF16(s.as_ptr(), s.len())
            }
        }
    }
    /// [`Self::clone_utf16`] of code units stored at any alignment. A trailing odd byte is dropped.
    pub fn clone_utf16_bytes(bytes: &[u8]) -> Self {
        let bytes = &bytes[..bytes.len() & !1];
        match crate::try_cast_slice(bytes) {
            Some(units) => Self::clone_utf16(units),
            None => Self::clone_utf16(&crate::vec_from_bytes(bytes).expect("even length")),
        }
    }
    pub fn create_atom(s: &[u8]) -> Self {
        // SAFETY: s.as_ptr()/len describe a valid byte slice.
        unsafe { BunString__createAtom(s.as_ptr(), s.len()) }
    }
    /// `None` if `bytes` is non-ASCII or too long to atomize.
    pub fn try_create_atom(bytes: &[u8]) -> Option<Self> {
        // SAFETY: bytes describes a valid slice.
        let atom = unsafe { BunString__tryCreateAtom(bytes.as_ptr(), bytes.len()) };
        if atom.tag == Tag::Dead {
            None
        } else {
            Some(atom)
        }
    }
    /// Atomized strings are interned in a thread-local table; falls back to a
    /// regular WTF copy if atomization fails. Cannot be used cross-thread.
    pub fn create_atom_if_possible(bytes: &[u8]) -> Self {
        if bytes.is_empty() {
            return Self::EMPTY;
        }
        if bytes.len() < 64 {
            if let Some(atom) = Self::try_create_atom(bytes) {
                return atom;
            }
        }
        Self::clone_utf8(bytes)
    }
    /// Wraps Latin-1 `bytes` in a `WTF::ExternalStringImpl` that calls
    /// `callback(ctx, buffer, len)` when the impl is destroyed.
    ///
    /// External strings are WTF strings whose bytes live elsewhere; `bytes` is
    /// borrowed (not copied). If `bytes.len() > max_length()`, `callback` is
    /// invoked immediately and a `dead` string is returned.
    ///
    /// SAFETY: the caller keeps `bytes` valid and unchanged until `callback` runs, and `ctx` valid until it returns.
    pub unsafe fn create_external<Ctx>(
        bytes: &[u8],
        ctx: &Ctx,
        callback: ExternalStringImplFreeFunction<Ctx>,
    ) -> Self {
        use core::ffi::c_void;
        debug_assert!(!bytes.is_empty());
        if bytes.len() > Self::max_length() {
            callback(ctx, bytes.as_ptr().cast_mut().cast::<c_void>(), bytes.len());
            return Self::DEAD;
        }
        let ctx_erased = core::ptr::from_ref(ctx).cast_mut().cast::<c_void>();
        let cb_erased: Option<extern "C" fn(*mut c_void, *mut c_void, usize)> =
            // SAFETY: same ABI: `&Ctx` is a thin pointer, and C++ calls it with `ctx_erased`.
            Some(unsafe { crate::cast_fn_ptr::<
                ExternalStringImplFreeFunction<Ctx>,
                extern "C" fn(*mut c_void, *mut c_void, usize),
            >(callback) });
        // SAFETY: bytes describes a valid slice; len <= max_length checked.
        let s = unsafe {
            BunString__createExternal(bytes.as_ptr(), bytes.len(), true, ctx_erased, cb_erased)
        };
        debug_assert!(s.tag != Tag::WTFStringImpl || s.as_wtf().ref_count() == 1);
        s
    }

    /// Max `WTF::StringImpl` length (in characters, not bytes):
    /// [`STRING_ALLOCATION_LIMIT`] clamped to [`WTF_STRING_MAX_LENGTH`].
    #[inline]
    pub fn max_length() -> usize {
        STRING_ALLOCATION_LIMIT
            .load(Ordering::Relaxed)
            .min(WTF_STRING_MAX_LENGTH)
    }

    /// Wraps Latin-1 `bytes` in a `WTF::ExternalStringImpl` that will **never** be
    /// freed.
    pub fn create_static_external(bytes: &'static [u8]) -> Self {
        debug_assert!(!bytes.is_empty());
        // SAFETY: bytes describes a valid slice; C++ side stores ptr/len
        // without copying and never frees it.
        unsafe { BunString__createStaticExternal(bytes.as_ptr(), bytes.len(), true) }
    }
    /// [`Self::create_static_external`] for Latin-1 bytes whose `WTF::StringImpl::hash()` is already known, so the
    /// result is thread-shareable without reading the bytes.
    pub fn create_static_external_latin1_with_hash(bytes: &'static [u8], hash: u32) -> Self {
        debug_assert!(!bytes.is_empty());
        // SAFETY: as above; `hash` is StringImpl::hash() of `bytes`.
        unsafe { BunString__createStaticExternalLatin1WithHash(bytes.as_ptr(), bytes.len(), hash) }
    }
    /// UTF-16 form of [`Self::create_static_external`].
    pub fn create_static_external_utf16(units: &'static [u16]) -> Self {
        debug_assert!(!units.is_empty());
        // SAFETY: the C++ side takes the length in code units and stores
        // ptr/len without copying or freeing.
        unsafe { BunString__createStaticExternal(units.as_ptr().cast::<u8>(), units.len(), false) }
    }
    /// [`Self::create_static_external_utf16`] for units whose `WTF::StringImpl::hash()` is already known.
    pub fn create_static_external_utf16_with_hash(units: &'static [u16], hash: u32) -> Self {
        debug_assert!(!units.is_empty());
        // SAFETY: as above; `hash` is StringImpl::hash() of `units`.
        unsafe { BunString__createStaticExternalUTF16WithHash(units.as_ptr(), units.len(), hash) }
    }
    /// Formats `args` into a WTF-backed string; an argument-free ASCII
    /// literal is returned as `static_` without copying.
    pub fn create_format(args: core::fmt::Arguments<'_>) -> Self {
        use core::fmt::Write;
        if let Some(s) = args.as_str() {
            return if s.is_ascii() {
                Self::static_(s)
            } else {
                Self::clone_utf8(s.as_bytes())
            };
        }
        let mut buf = std::string::String::with_capacity(128);
        let _ = buf.write_fmt(args);
        Self::clone_utf8(buf.as_bytes())
    }
    /// Returns `(String, ptr)` where `ptr` is `len` writable bytes — or
    /// `(DEAD, [])` when `len` is over the maximum string length and
    /// `(OUT_OF_MEMORY, [])` when WTF could not allocate (check `is_dead()`
    /// before using the buffer).
    pub fn create_uninitialized_latin1(len: usize) -> (Self, &'static mut [u8]) {
        let s = BunString__fromLatin1Unitialized(len);
        if s.tag != Tag::WTFStringImpl {
            return (s, &mut []);
        }
        debug_assert_eq!(s.as_wtf().ref_count(), 1);
        // SAFETY: WTF tag verified above; impl has a writable latin1 buffer of
        // `len`. `ptr` points at `len` writable bytes owned by the new WTF
        // impl; the `'static` lifetime is actually tied to `s` — caller must
        // not outlive it.
        let buf = unsafe {
            let ptr = (*s.value.wtf_string_impl).m_ptr.latin1.cast_mut();
            core::slice::from_raw_parts_mut(ptr, len)
        };
        (s, buf)
    }
    pub fn create_uninitialized_utf16(len: usize) -> (Self, &'static mut [u16]) {
        let s = BunString__fromUTF16Unitialized(len);
        if s.tag != Tag::WTFStringImpl {
            return (s, &mut []);
        }
        debug_assert_eq!(s.as_wtf().ref_count(), 1);
        // SAFETY: see `create_uninitialized_latin1`.
        let buf = unsafe {
            let ptr = (*s.value.wtf_string_impl).m_ptr.utf16.cast_mut();
            core::slice::from_raw_parts_mut(ptr, len)
        };
        (s, buf)
    }

    /// Takes ownership of a globally-allocated (mimalloc-backed) Latin-1
    /// buffer and wraps it in a WTF::ExternalStringImpl. `DEAD` (bytes freed)
    /// when longer than [`Self::max_length`].
    pub fn create_external_globally_allocated_latin1(bytes: Vec<u8>) -> Self {
        if bytes.is_empty() {
            return Self::EMPTY;
        }
        if bytes.len() > Self::max_length() {
            return Self::DEAD;
        }
        // Do NOT call `into_boxed_slice()` — when `len < capacity` it issues a
        // shrink_to_fit realloc. mimalloc's `mi_free` only needs the original
        // base pointer (capacity is recovered from the heap), so leaking the
        // spare capacity to the ExternalStringImpl finalizer is correct.
        let mut bytes = core::mem::ManuallyDrop::new(bytes);
        let (ptr, len) = (bytes.as_mut_ptr(), bytes.len());
        // SAFETY: ownership transferred to WTF::ExternalStringImpl, which frees
        // via mimalloc (the global allocator).
        unsafe { BunString__createExternalGloballyAllocatedLatin1(ptr, len) }
    }

    /// UTF-16 form of [`Self::create_external_globally_allocated_latin1`].
    pub fn create_external_globally_allocated_utf16(bytes: Vec<u16>) -> Self {
        if bytes.is_empty() {
            return Self::EMPTY;
        }
        if bytes.len() > Self::max_length() {
            return Self::DEAD;
        }
        // See `create_external_globally_allocated_latin1` — avoid the
        // `into_boxed_slice()` shrink-realloc when `len < capacity`.
        let mut bytes = core::mem::ManuallyDrop::new(bytes);
        let (ptr, len) = (bytes.as_mut_ptr(), bytes.len());
        // SAFETY: see `create_external_globally_allocated_latin1`.
        unsafe { BunString__createExternalGloballyAllocatedUTF16(ptr, len) }
    }

    /// UTF-8 `bytes` → external WTF-backed string: adopts the allocation as
    /// Latin-1 when all-ASCII, otherwise adopts a transcode of it.
    /// `DEAD` when longer than [`Self::max_length`], `OUT_OF_MEMORY` when the
    /// transcode could not allocate.
    pub fn from_owned_utf8(bytes: Vec<u8>) -> Self {
        use strings::DecodedUtf8;
        match strings::decode_utf8_alloc(&bytes, false) {
            Ok(DecodedUtf8::Ascii) => Self::create_external_globally_allocated_latin1(bytes),
            Ok(DecodedUtf8::Latin1(latin1)) => {
                Self::create_external_globally_allocated_latin1(latin1)
            }
            Ok(DecodedUtf8::Utf16(utf16)) => Self::create_external_globally_allocated_utf16(utf16),
            Err(_) => Self::utf16_transcode_failure(&bytes),
        }
    }

    /// A UTF-8 → UTF-16 transcode of `utf8` whose output could not be
    /// allocated: `DEAD` when the result could not have fit in a string anyway,
    /// `OUT_OF_MEMORY` otherwise.
    pub fn utf16_transcode_failure(utf8: &[u8]) -> Self {
        if Self::utf16_transcode_too_long(utf8) {
            Self::DEAD
        } else {
            Self::OUT_OF_MEMORY
        }
    }

    /// Whether the UTF-16 form of `utf8` would be longer than
    /// [`Self::max_length`].
    pub fn utf16_transcode_too_long(utf8: &[u8]) -> bool {
        // UTF-16 never has more units than UTF-8 has bytes.
        utf8.len() > Self::max_length()
            && strings::element_length_utf8_into_utf16(utf8) > Self::max_length()
    }

    /// Clone an OS-native path slice into a WTF-backed string (UTF-8 on
    /// POSIX, UTF-16 on Windows).
    pub fn create_from_os_path(os_path: crate::OSPathSlice<'_>) -> Self {
        #[cfg(not(windows))]
        {
            Self::clone_utf8(os_path)
        }
        #[cfg(windows)]
        {
            Self::clone_utf16(os_path)
        }
    }
    /// `WTF::adoptRef` — wrap a raw `*mut WTFStringImplStruct`, **adopting**
    /// an existing +1 ref (no inc). Inverse of [`leak_wtf_impl`]. Null → `EMPTY`.
    #[inline]
    pub fn adopt_wtf_impl(wtf: WTFStringImpl) -> Self {
        if wtf.is_null() {
            return Self::EMPTY;
        }
        Self {
            tag: Tag::WTFStringImpl,
            value: StringImpl {
                wtf_string_impl: wtf,
            },
        }
    }
    /// Extract the raw `*mut WTFStringImplStruct`
    /// from a WTF-backed string, transferring ownership of the +1 ref to the caller. Returns
    /// null for non-WTF tags.
    #[inline]
    pub fn leak_wtf_impl(self) -> WTFStringImpl {
        let this = core::mem::ManuallyDrop::new(self);
        if this.tag == Tag::WTFStringImpl {
            // SAFETY: tag checked.
            unsafe { this.value.wtf_string_impl }
        } else {
            core::ptr::null_mut()
        }
    }
    pub fn from_wtf(wtf: crate::WTFString) -> Self {
        if wtf.length() == 0 {
            return Self::EMPTY;
        }
        Self::adopt_wtf_impl(wtf.into_raw())
    }
    /// The `WTF::StringImpl` of a WTF-backed string, with this string's ref on it.
    pub fn into_wtf(self) -> Option<crate::WTFString> {
        let wtf = self.leak_wtf_impl();
        // SAFETY: non-null, and `leak_wtf_impl` has given up the ref.
        (!wtf.is_null()).then(|| unsafe { crate::WTFString::adopt(wtf) })
    }
    /// An isolated copy of a WTF-backed impl (+1, `clone()` for other tags),
    /// for handing the value to one other thread; not for sharing one impl
    /// between VMs.
    pub fn thread_isolated_copy(&self) -> String {
        let copy = if self.tag == Tag::WTFStringImpl {
            BunString__threadIsolatedCopy(self)
        } else {
            self.clone()
        };
        debug_assert!(copy.is_thread_isolated());
        copy
    }
    /// Make a WTF-backed impl safe to hand to any number of threads/VMs:
    /// isolated if it was an atom/symbol/substring, pre-hashed, and never
    /// atomized in place; hand it out with `clone()`. An addon's external string has to be copied first.
    pub fn make_thread_shareable(&mut self) {
        if self.tag == Tag::WTFStringImpl {
            BunString__makeThreadShareable(self)
        }
        debug_assert!(self.is_thread_shareable());
    }
    /// An external string, whose owner gets the characters back.
    #[inline]
    pub fn borrows_characters(&self) -> bool {
        self.tag == Tag::WTFStringImpl && self.as_wtf().borrows_characters()
    }
    /// What [`thread_isolated_copy`] yields: no thread-affine state (not an
    /// atom, symbol or substring), so the value may be handed to one other
    /// thread. Non-WTF tags are inert and always qualify.
    #[inline]
    pub(crate) fn is_thread_isolated(&self) -> bool {
        self.tag != Tag::WTFStringImpl || self.as_wtf().is_thread_isolated()
    }
    /// What [`make_thread_shareable`] yields: isolated, pre-hashed and never
    /// atomized in place, so any number of threads may hold it.
    #[inline]
    pub(crate) fn is_thread_shareable(&self) -> bool {
        self.tag != Tag::WTFStringImpl || self.as_wtf().is_thread_shareable()
    }

    #[inline]
    fn ref_(&self) {
        if self.tag == Tag::WTFStringImpl {
            self.as_wtf().r#ref()
        }
    }
    #[inline]
    fn deref(&self) {
        if self.tag == Tag::WTFStringImpl {
            self.as_wtf().deref()
        }
    }

    #[inline]
    pub fn length(&self) -> usize {
        match self.tag {
            Tag::WTFStringImpl => self.as_wtf().length() as usize,
            Tag::EncodedSlice | Tag::StaticEncodedSlice => self.encoded().len,
            Tag::Dead | Tag::Empty | Tag::OutOfMemory => 0,
        }
    }
    #[inline]
    pub fn is_empty(&self) -> bool {
        self.tag == Tag::Empty || self.length() == 0
    }
    pub fn is_utf16(&self) -> bool {
        match self.tag {
            Tag::WTFStringImpl => !self.as_wtf().is_8bit(),
            Tag::EncodedSlice | Tag::StaticEncodedSlice => self.encoded().is_16bit(),
            _ => false,
        }
    }
    pub fn is_utf8(&self) -> bool {
        matches!(self.tag, Tag::EncodedSlice | Tag::StaticEncodedSlice) && self.encoded().is_utf8()
    }
    pub fn is_8bit(&self) -> bool {
        match self.tag {
            Tag::WTFStringImpl => self.as_wtf().is_8bit(),
            Tag::EncodedSlice => !self.encoded().is_16bit(),
            _ => true,
        }
    }
    /// Raw byte view (Latin-1 or UTF-16 bytes — NOT necessarily UTF-8).
    pub fn byte_slice(&self) -> &[u8] {
        match self.tag {
            Tag::EncodedSlice | Tag::StaticEncodedSlice => self.encoded().byte_slice(),
            Tag::WTFStringImpl => self.as_wtf().byte_slice(),
            _ => &[],
        }
    }
    /// Latin-1 byte view; debug-asserts `is_8bit()`.
    pub fn latin1(&self) -> &[u8] {
        debug_assert!(self.is_8bit());
        match self.tag {
            Tag::WTFStringImpl => self.as_wtf().latin1_slice(),
            Tag::EncodedSlice | Tag::StaticEncodedSlice => self.encoded().slice(),
            _ => &[],
        }
    }
    pub fn utf16(&self) -> &[u16] {
        debug_assert!(self.is_utf16());
        match self.tag {
            Tag::WTFStringImpl => self.as_wtf().utf16_slice(),
            Tag::EncodedSlice | Tag::StaticEncodedSlice => self.encoded().utf16_slice(),
            _ => &[],
        }
    }
    pub fn ensure_hash(&self) {
        if self.tag == Tag::WTFStringImpl {
            self.as_wtf().ensure_hash()
        }
    }

    /// Narrow this string into `dst` iff it is non-empty, fits, and every code
    /// unit is ASCII (`< 0x80`). UTF-16 narrows via
    /// [`strings::narrow_ascii_u16`]; 8-bit copies after rejecting any high
    /// Latin-1 byte. Returns `Some(&mut dst[..len])` on success.
    pub(crate) fn ascii_into<'a>(&self, dst: &'a mut [u8]) -> Option<&'a mut [u8]> {
        let len = self.length();
        if len == 0 || len > dst.len() {
            return None;
        }
        if self.is_utf16() {
            crate::strings::narrow_ascii_u16(self.utf16(), dst)
        } else {
            let src = self.byte_slice();
            if strings::first_non_ascii(src).is_some() {
                return None;
            }
            let dst = &mut dst[..len];
            dst.copy_from_slice(src);
            Some(dst)
        }
    }

    /// Case-insensitive ASCII lookup against a comptime string map whose keys
    /// are lowercase ASCII.
    /// UTF-16 inputs are narrowed (non-ASCII code unit ⇒ miss); 8-bit inputs
    /// delegate straight to [`strings::in_map_case_insensitive`].
    pub fn in_map_case_insensitive<M: crate::comptime_string_map::ComptimeStringMap>(
        &self,
        map: &M,
    ) -> Option<M::Value>
    where
        M::Value: Copy,
    {
        if self.is_utf16() {
            let mut buf = [0u8; 256];
            strings::in_map_case_insensitive(self.ascii_into(&mut buf)?, map)
        } else {
            strings::in_map_case_insensitive(self.byte_slice(), map)
        }
    }

    /// Clamp to `len` code units. Borrows `self`'s storage; for
    /// `WTFStringImpl` longer than `len` this is an `EncodedSlice` view into
    /// the impl's buffer.
    #[inline]
    pub fn trunc(&self, len: usize) -> StringView<'_> {
        if self.length() <= len {
            return StringView::new(self);
        }
        StringView::from_encoded(self.to_encoded_slice().trunc(len))
    }

    /// Borrowed slice from `start_index` to end.
    pub fn substring(&self, start_index: usize) -> StringView<'_> {
        let len = self.length();
        self.substring_with_len(start_index.min(len), len)
    }

    /// Borrowed slice of `start_index..end_index`.
    pub fn substring_with_len(&self, start_index: usize, end_index: usize) -> StringView<'_> {
        match self.tag {
            Tag::EncodedSlice | Tag::StaticEncodedSlice => {
                StringView::from_encoded(self.encoded().substring_with_len(start_index, end_index))
            }
            Tag::WTFStringImpl => {
                let w = self.as_wtf();
                if w.is_8bit() {
                    StringView::from_encoded(EncodedSlice::latin1(
                        &w.latin1_slice()[start_index..end_index],
                    ))
                } else {
                    StringView::from_encoded(EncodedSlice::utf16(
                        &w.utf16_slice()[start_index..end_index],
                    ))
                }
            }
            _ => StringView::new(self),
        }
    }

    /// Owned slice of the code units `range`. It holds a ref on the storage of `self` unless a copy is smaller.
    pub fn shared_substring(&self, range: core::ops::Range<usize>) -> String {
        if range.len() == self.length() {
            self.clone()
        } else if self.tag == Tag::WTFStringImpl && !range.is_empty() {
            BunString__createSubstringSharingImpl(self, range.start, range.len())
        } else {
            String::clone(&self.substring_with_len(range.start, range.end))
        }
    }

    /// UTF-8 bytes of `self`: borrowed when already UTF-8 (incl. 8-bit
    /// all-ASCII), otherwise a transcoded copy. Never takes a ref.
    #[inline]
    pub fn to_utf8(&self) -> Utf8Bytes<'_> {
        match self.tag {
            Tag::WTFStringImpl => self.as_wtf().to_utf8(),
            Tag::EncodedSlice => self.encoded().to_utf8(),
            Tag::StaticEncodedSlice => Utf8Bytes::Borrowed(self.static_bytes()),
            _ => Utf8Bytes::EMPTY,
        }
    }
    /// Consuming [`to_utf8`] for storing the result: moves `self`'s ref into
    /// `Shared` (8-bit all-ASCII WTF), transcodes, or copies a borrowed
    /// `EncodedSlice` so the result never depends on `self`'s backing.
    ///
    /// [`to_utf8`]: Self::to_utf8
    pub fn into_utf8(self) -> Utf8Bytes<'static> {
        match self.tag {
            Tag::WTFStringImpl => {
                let wtf = self.as_wtf();
                if !wtf.is_8bit() {
                    return Utf8Bytes::Owned(strings::to_utf8_alloc(wtf.utf16_slice()));
                }
                if let Some(utf8) = strings::to_utf8_from_latin1(wtf.latin1_slice()) {
                    return Utf8Bytes::Owned(utf8);
                }
                Utf8Bytes::Shared(self)
            }
            Tag::EncodedSlice => self.encoded().to_utf8().into_owned(),
            Tag::StaticEncodedSlice => Utf8Bytes::Borrowed(self.static_bytes()),
            _ => Utf8Bytes::EMPTY,
        }
    }
    /// `String::static_` stores an ASCII `'static` literal with no encoding tag.
    #[inline]
    fn static_bytes(&self) -> &'static [u8] {
        debug_assert_eq!(self.tag, Tag::StaticEncodedSlice);
        // SAFETY: `StaticEncodedSlice` ⇒ `encoded` is active and borrows `'static` bytes.
        unsafe { self.value.encoded }.slice()
    }
    /// Returns `Some(utf8_bytes)` only if this is already valid UTF-8 with no
    /// transcoding needed.
    pub fn as_utf8(&self) -> Option<&[u8]> {
        match self.tag {
            Tag::WTFStringImpl => {
                let w = self.as_wtf();
                if w.is_8bit() && strings::is_all_ascii(w.latin1_slice()) {
                    Some(w.latin1_slice())
                } else {
                    None
                }
            }
            Tag::EncodedSlice | Tag::StaticEncodedSlice => {
                let encoded = self.encoded();
                if encoded.is_16bit() {
                    return None;
                }
                if encoded.is_utf8() {
                    return Some(encoded.slice());
                }
                if strings::is_all_ascii(encoded.slice()) {
                    return Some(encoded.slice());
                }
                None
            }
            _ => Some(b""),
        }
    }
    pub fn to_owned_slice(&self) -> Vec<u8> {
        self.to_utf8().into_vec()
    }

    pub fn eql_utf8(&self, other: &[u8]) -> bool {
        self.to_utf8().slice() == other
    }
    /// Equality against ASCII bytes. Dispatches on encoding so only
    /// `ascii.len()` units are touched; never scans or transcodes `self`.
    #[inline]
    pub fn eq_ascii(&self, ascii: &[u8]) -> bool {
        self.to_encoded_slice().eq_ascii(ascii)
    }

    /// ASCII prefix check. Dispatches on encoding so only `ascii.len()`
    /// units are touched; never scans or transcodes `self`.
    #[inline]
    pub fn starts_with_ascii(&self, ascii: &[u8]) -> bool {
        self.to_encoded_slice().starts_with_ascii(ascii)
    }

    /// True when `self` holds no string: [`Tag::Dead`] or [`Tag::OutOfMemory`].
    #[inline]
    pub fn is_dead(&self) -> bool {
        matches!(self.tag, Tag::Dead | Tag::OutOfMemory)
    }

    /// Borrow as an `EncodedSlice` (any tag; no ref taken).
    pub fn to_encoded_slice(&self) -> EncodedSlice<'_> {
        match self.tag {
            Tag::EncodedSlice | Tag::StaticEncodedSlice => self.encoded(),
            Tag::WTFStringImpl => {
                let w = self.as_wtf();
                if w.is_8bit() {
                    EncodedSlice::latin1(w.latin1_slice())
                } else {
                    EncodedSlice::utf16(w.utf16_slice())
                }
            }
            _ => EncodedSlice::EMPTY,
        }
    }

    /// Encoding-aware equality.
    pub fn eql(&self, other: &Self) -> bool {
        self.to_encoded_slice().eql(other.to_encoded_slice())
    }

    /// Exact number of UTF-8 bytes needed to encode `self`.
    pub fn utf8_byte_length(&self) -> usize {
        match self.tag {
            Tag::WTFStringImpl => self.as_wtf().utf8_byte_length(),
            Tag::EncodedSlice | Tag::StaticEncodedSlice => self.encoded().utf8_byte_length(),
            Tag::Dead | Tag::Empty | Tag::OutOfMemory => 0,
        }
    }

    /// Number of bytes the UTF-16LE encoding of `self` would occupy.
    pub fn utf16_byte_length(&self) -> usize {
        match self.tag {
            Tag::WTFStringImpl => self.as_wtf().utf16_byte_length(),
            Tag::EncodedSlice | Tag::StaticEncodedSlice => self.encoded().utf16_byte_length(),
            Tag::Dead | Tag::Empty | Tag::OutOfMemory => 0,
        }
    }

    /// Allocate a NUL-terminated UTF-8 copy.
    pub fn to_owned_slice_z(&self) -> crate::ZBox {
        self.to_encoded_slice().to_owned_slice_z()
    }

    /// Terminal column width of `self`, treating ANSI escape sequences as
    /// zero-width.
    /// Dispatches on encoding to [`strings::visible::width::exclude_ansi_colors`].
    pub fn visible_width_exclude_ansi_colors(&self, ambiguous_as_wide: bool) -> usize {
        use crate::strings::visible::width::exclude_ansi_colors as w;
        if self.is_utf16() {
            return w::utf16(self.utf16(), ambiguous_as_wide);
        }
        if self.is_utf8() {
            return w::utf8(self.encoded().slice());
        }
        w::latin1(self.latin1(), ambiguous_as_wide)
    }

    /// Coarse encoding classifier.
    pub fn encoding(&self) -> strings::EncodingNonAscii {
        if self.is_utf16() {
            strings::EncodingNonAscii::Utf16
        } else if self.is_utf8() {
            strings::EncodingNonAscii::Utf8
        } else {
            strings::EncodingNonAscii::Latin1
        }
    }

    /// Encode `self` into `buf` as NUL-terminated UTF-16, returning the unit
    /// count (excluding the NUL), or `None` when `self`'s UTF-16 form plus the
    /// NUL would not fit. Bounds-checked for all three backing encodings; the
    /// caller owns mapping `None` to an error (e.g. `ENAMETOOLONG`).
    pub fn encode_into_utf16_buf_z(&self, buf: &mut [u16]) -> Option<usize> {
        let cap = buf.len().checked_sub(1)?;
        let len = match self.encoding() {
            strings::EncodingNonAscii::Utf8 => {
                strings::try_convert_utf8_to_utf16_in_buffer(&mut buf[..cap], self.utf8())?.len()
            }
            strings::EncodingNonAscii::Utf16 => {
                let src = self.utf16();
                if src.len() > cap {
                    return None;
                }
                buf[..src.len()].copy_from_slice(src);
                src.len()
            }
            strings::EncodingNonAscii::Latin1 => {
                let src = self.latin1();
                if src.len() > cap {
                    return None;
                }
                strings::copy_latin1_into_utf16(&mut buf[..src.len()], src);
                src.len()
            }
        };
        buf[len] = 0;
        Some(len)
    }

    /// Raw UTF-8 byte slice. Debug-asserts `self` is a UTF-8-safe
    /// `EncodedSlice`/`StaticEncodedSlice` (use [`as_utf8`] for the checked
    /// variant).
    #[inline]
    pub(crate) fn utf8(&self) -> &[u8] {
        debug_assert!(matches!(
            self.tag,
            Tag::EncodedSlice | Tag::StaticEncodedSlice
        ));
        debug_assert!(self.as_utf8().is_some());
        self.encoded().slice()
    }

    /// Consume `self` into a [`Utf8WithString`].
    #[inline]
    pub fn into_utf8_with_string(self) -> Utf8WithString {
        let utf8 = match self.to_utf8() {
            Utf8Bytes::Owned(v) => Some(v),
            _ => None,
        };
        Utf8WithString { utf8, string: self }
    }

    /// [`into_utf8_with_string`] then [`Utf8WithString::make_thread_isolated`].
    ///
    /// [`into_utf8_with_string`]: Self::into_utf8_with_string
    #[inline]
    pub fn into_utf8_with_string_thread_isolated(self) -> Utf8WithString {
        let mut out = self.into_utf8_with_string();
        out.make_thread_isolated();
        out
    }

    /// Code unit at `index`, widened to `u16` regardless of encoding. Caller
    /// must ensure `index < self.length()`.
    #[inline]
    pub fn char_at(&self, index: usize) -> u16 {
        self.to_encoded_slice().char_at(index)
    }

    pub fn index_of_ascii_char(&self, chr: u8) -> Option<usize> {
        debug_assert!(chr < 128);
        if self.is_utf16() {
            self.utf16().iter().position(|&c| c == chr as u16)
        } else {
            strings::index_of_char_usize(self.byte_slice(), chr)
        }
    }

    /// Owned allocation size in bytes (not character count). `0` for
    /// static/empty/dead.
    pub fn estimated_size(&self) -> usize {
        match self.tag {
            Tag::Dead | Tag::Empty | Tag::OutOfMemory | Tag::StaticEncodedSlice => 0,
            Tag::EncodedSlice => self.encoded().len,
            Tag::WTFStringImpl => self.as_wtf().byte_length(),
        }
    }
}
impl crate::OptionsEnvArg for String {
    #[inline]
    fn from_slice(s: &[u8]) -> Self {
        String::clone_utf8(s)
    }
    #[inline]
    fn from_buf(buf: Vec<u8>) -> Self {
        String::clone_utf8(&buf)
    }
}

impl Default for String {
    #[inline]
    fn default() -> Self {
        Self::EMPTY
    }
}
// SAFETY: `String` is a tag + raw ptr to a `WTF::StringImpl` (or a borrowed
// `EncodedSlice` slice / static / dead sentinel). All non-WTF tags are trivially
// `Send + Sync` (no interior mutability, no refcount). A `WTF::StringImpl`'s
// refcount is atomic; the hazards are per-thread atom tables and the lazily
// computed hash/flags (see "Cross-thread string hazards" in `src/CLAUDE.md`).
//
// We keep the blanket impls to match the C++ `BunString`
// FFI contract (the type must round-trip by value through `extern "C"` and sit
// in `Send + Sync` containers), and instead enforce the invariant at the
// boundary: code that moves a `String` to one other thread calls
// [`String::thread_isolated_copy`], code that shares one impl between
// threads/VMs calls [`String::make_thread_shareable`] (asserting
// [`String::is_thread_isolated`] / [`String::is_thread_shareable`]).
unsafe impl Send for String {}
// SAFETY: same contract as the `Send` impl above — a hand-off requires
// `is_thread_isolated()`, sharing `is_thread_shareable()`; non-WTF tags are
// inert and trivially `Sync`.
unsafe impl Sync for String {}

impl Drop for String {
    #[inline]
    fn drop(&mut self) {
        self.deref();
    }
}
impl Clone for String {
    /// +1 on the same `WTF::StringImpl`; a copy of the bytes a [`StringView`] or [`StringOrView`] borrows.
    #[inline]
    fn clone(&self) -> Self {
        if self.tag == Tag::EncodedSlice {
            return self.encoded().to_owned_string();
        }
        self.ref_();
        Self {
            tag: self.tag,
            value: self.value,
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// `StringView<'a>` — a by-value *borrow* of a `String`. Holds the same 24
// bytes but never owns a ref; the lifetime ties it to the `String` (or byte
// slice) it was derived from. Derefs to `&String`.
// ──────────────────────────────────────────────────────────────────────────
#[repr(transparent)]
pub struct StringView<'a>(
    core::mem::ManuallyDrop<String>,
    core::marker::PhantomData<&'a String>,
);

impl<'a> StringView<'a> {
    pub const EMPTY: StringView<'static> = StringView(
        core::mem::ManuallyDrop::new(String::EMPTY),
        core::marker::PhantomData,
    );
    pub const DEAD: StringView<'static> = StringView(
        core::mem::ManuallyDrop::new(String::DEAD),
        core::marker::PhantomData,
    );

    #[inline]
    pub fn new(s: &'a String) -> Self {
        Self(
            core::mem::ManuallyDrop::new(String {
                tag: s.tag,
                value: s.value,
            }),
            core::marker::PhantomData,
        )
    }
    /// Borrow `bytes` (no copy); scans and tags UTF-8 if any byte is non-ASCII.
    #[inline]
    pub fn from_bytes(bytes: &'a [u8]) -> Self {
        Self::from_encoded(EncodedSlice::from_bytes(bytes))
    }
    /// Borrow `bytes` as UTF-8 (no copy, no scan).
    #[inline]
    pub fn borrow_utf8(bytes: &'a [u8]) -> Self {
        Self::from_encoded(EncodedSlice::utf8(bytes))
    }
    /// Borrow `bytes` as ASCII/Latin-1 (no copy, no scan).
    #[inline]
    pub fn ascii(bytes: &'a [u8]) -> Self {
        Self::from_encoded(EncodedSlice::latin1(bytes))
    }
    /// `'static` ASCII/Latin-1 literal (no scan).
    #[inline]
    pub fn static_<S: ?Sized + AsRef<[u8]>>(s: &'static S) -> StringView<'static> {
        StringView(
            core::mem::ManuallyDrop::new(String::static_(s)),
            core::marker::PhantomData,
        )
    }
    #[inline]
    pub fn from_encoded(encoded: EncodedSlice<'a>) -> Self {
        Self(
            core::mem::ManuallyDrop::new(String::wrap(Tag::EncodedSlice, encoded)),
            core::marker::PhantomData,
        )
    }
    /// Lend `views` where an array of `String` is read, such as an FFI call.
    #[inline]
    pub fn as_strings<'s>(views: &'s [StringView<'a>]) -> &'s [String] {
        // SAFETY: `StringView` is `repr(transparent)` over `ManuallyDrop<String>`, itself transparent over `String`, and `'s` cannot outlive `'a`.
        unsafe { &*(core::ptr::from_ref(views) as *const [String]) }
    }
    /// UTF-8 bytes of the viewed storage; borrows for ASCII/UTF-8, allocates
    /// otherwise. Tied to `'a` (the owner), not to this view.
    #[inline]
    pub fn to_utf8(&self) -> Utf8Bytes<'a> {
        let utf8 = self.0.to_utf8();
        // SAFETY: the bytes belong to the `'a` owner this view borrows, not to
        // the 24-byte view itself.
        unsafe { core::mem::transmute::<Utf8Bytes<'_>, Utf8Bytes<'a>>(utf8) }
    }
}
impl core::ops::Deref for StringView<'_> {
    type Target = String;
    #[inline]
    fn deref(&self) -> &String {
        &self.0
    }
}
impl core::fmt::Display for StringView<'_> {
    #[inline]
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        core::fmt::Display::fmt(&**self, f)
    }
}

/// An owned [`String`], or `'a` bytes borrowed like a [`StringView`]. No `DerefMut`: taking the `String` out would lose `'a`.
#[repr(transparent)]
pub struct StringOrView<'a>(String, core::marker::PhantomData<&'a [u8]>);

impl<'a> StringOrView<'a> {
    pub const EMPTY: StringOrView<'static> = StringOrView(String::EMPTY, core::marker::PhantomData);

    /// Borrow `bytes` (no copy); scans and tags UTF-8 if any byte is non-ASCII.
    #[inline]
    pub fn from_bytes(bytes: &'a [u8]) -> Self {
        Self(
            String::wrap(Tag::EncodedSlice, EncodedSlice::from_bytes(bytes)),
            core::marker::PhantomData,
        )
    }
}
impl From<String> for StringOrView<'_> {
    #[inline]
    fn from(owned: String) -> Self {
        Self(owned, core::marker::PhantomData)
    }
}
impl core::ops::Deref for StringOrView<'_> {
    type Target = String;
    #[inline]
    fn deref(&self) -> &String {
        &self.0
    }
}
impl core::fmt::Display for StringOrView<'_> {
    #[inline]
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        core::fmt::Display::fmt(&**self, f)
    }
}

impl core::fmt::Display for String {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        // The bytes may be invalid UTF-8: `borrow_utf8` accepts any bytes, such as a file name, and
        // `to_utf8` returns them unchanged.
        write!(f, "{}", bstr::BStr::new(self.to_utf8().slice()))
    }
}

impl core::fmt::Display for EncodedSlice<'_> {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        if self.is_utf8() {
            return write!(f, "{}", crate::fmt::s(self.slice()));
        }
        if self.is_16bit() {
            return crate::fmt::format_utf16_type(self.utf16_slice(), f);
        }
        crate::fmt::format_latin1(self.slice(), f)
    }
}

// `EncodedSlice` pointer-tag scheme. Flag bits live in the pointer's high
// byte; untagging truncates to 53 bits. Never set bit 62: C++ would take
// ownership of the buffer and free it (`Zig::isTaggedExternalPtr`).
const TAG_UTF8_BIT: usize = 1usize << 61;
const TAG_UTF16_BIT: usize = 1usize << 63;
const UNTAG_MASK: usize = (1usize << 53) - 1;

/// `{tagged ptr, len}` with encoding bits (Latin-1 / UTF-8 / UTF-16) in the
/// pointer's high byte; borrows `'a`. Also the [`String`] union arm.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct EncodedSlice<'a> {
    /// Tagged pointer — never dereference directly; use `untagged_ptr()`.
    _unsafe_ptr_do_not_use: *const u8,
    pub len: usize,
    _marker: PhantomData<&'a [u8]>,
}
crate::assert_ffi_layout!(EncodedSlice<'static>, 16, 8);

impl<'a> EncodedSlice<'a> {
    pub const EMPTY: Self = Self::from_tagged_ptr(b"".as_ptr(), 0);

    /// Construct from an already-tagged pointer + length pair. `ptr` is stored
    /// verbatim — tag bits are not touched. Caller vouches for `'a`.
    #[inline]
    pub(crate) const fn from_tagged_ptr(ptr: *const u8, len: usize) -> Self {
        Self {
            _unsafe_ptr_do_not_use: ptr,
            len,
            _marker: PhantomData,
        }
    }
    #[inline(always)]
    const fn detach_lifetime(self) -> EncodedSlice<'static> {
        EncodedSlice::from_tagged_ptr(self._unsafe_ptr_do_not_use, self.len)
    }

    /// Raw tagged pointer (top-bit flags intact). Do **not** dereference.
    #[inline]
    const fn tagged_ptr(self) -> *const u8 {
        self._unsafe_ptr_do_not_use
    }
    #[inline]
    pub const fn is_empty(self) -> bool {
        self.len == 0
    }
    #[inline]
    pub fn is_16bit(self) -> bool {
        (self._unsafe_ptr_do_not_use as usize) & TAG_UTF16_BIT != 0
    }
    #[inline]
    pub fn is_utf8(self) -> bool {
        (self._unsafe_ptr_do_not_use as usize) & TAG_UTF8_BIT != 0
    }
    #[inline]
    fn mark(&mut self, bit: usize) {
        self._unsafe_ptr_do_not_use = ((self._unsafe_ptr_do_not_use as usize) | bit) as *const u8;
    }
    /// Strip the flag bits — truncate to the low 53 bits.
    #[inline]
    pub fn untagged(ptr: *const u8) -> *const u8 {
        ((ptr as usize) & UNTAG_MASK) as *const u8
    }

    /// Borrow `s` as Latin-1/ASCII (no encoding tag).
    #[inline]
    pub const fn latin1(s: &'a [u8]) -> Self {
        Self::from_tagged_ptr(s.as_ptr(), s.len())
    }
    /// Borrow UTF-8 bytes (sets the UTF-8 ptr-tag).
    #[inline]
    pub fn utf8(s: &'a [u8]) -> Self {
        let mut slice = Self::latin1(s);
        slice.mark(TAG_UTF8_BIT);
        slice
    }
    /// Borrow UTF-16 code units (sets the 16-bit ptr-tag).
    #[inline]
    pub fn utf16(s: &'a [u16]) -> Self {
        let mut slice = Self::from_tagged_ptr(s.as_ptr().cast(), s.len());
        slice.mark(TAG_UTF16_BIT);
        slice
    }

    /// Borrow `slice`; if it contains any non-ASCII byte, sets the UTF-8
    /// ptr-tag.
    #[inline]
    pub fn from_bytes(slice: &'a [u8]) -> Self {
        if !strings::is_all_ascii(slice) {
            Self::utf8(slice)
        } else {
            Self::latin1(slice)
        }
    }

    #[inline]
    fn untagged_ptr(self) -> *const u8 {
        Self::untagged(self.tagged_ptr())
    }
    /// 8-bit byte view (Latin-1 or UTF-8). Caller must ensure `!is_16bit()`.
    #[inline]
    pub fn slice(self) -> &'a [u8] {
        if self.len == 0 {
            return &[];
        }
        debug_assert!(
            !self.is_16bit(),
            "EncodedSlice::slice() on UTF-16; use to_utf8()"
        );
        // SAFETY: the constructor stored a valid ptr/len for `'a`; flag bits
        // stripped.
        unsafe { core::slice::from_raw_parts(self.untagged_ptr(), self.len) }
    }
    /// UTF-16 code-unit view. Caller must ensure `is_16bit()`.
    #[inline]
    pub fn utf16_slice(self) -> &'a [u16] {
        if self.len == 0 {
            return &[];
        }
        debug_assert!(self.is_16bit());
        // SAFETY: a 16-bit-tagged constructor stored a 2-byte-aligned ptr
        // valid for `len` u16 units for `'a`; flag bits stripped (the cast
        // goes `usize → *const u16` directly to keep the alignment lint quiet).
        unsafe { core::slice::from_raw_parts(self.untagged_ptr() as usize as *const u16, self.len) }
    }
    /// Raw bytes regardless of encoding (`len * 2` for UTF-16).
    pub fn byte_slice(self) -> &'a [u8] {
        if self.len == 0 {
            return &[];
        }
        let bytes = if self.is_16bit() {
            self.len * 2
        } else {
            self.len
        };
        // SAFETY: constructor stored a valid ptr for `len` elements of the
        // tagged width; `bytes` is exactly that element count times element
        // size.
        unsafe { core::slice::from_raw_parts(self.untagged_ptr(), bytes) }
    }

    /// Exact UTF-8 byte length needed to encode this string.
    pub fn utf8_byte_length(self) -> usize {
        if self.is_utf8() {
            return self.len;
        }
        if self.is_16bit() {
            return crate::strings::element_length_utf16_into_utf8(self.utf16_slice());
        }
        bun_simdutf_sys::simdutf::length::utf8::from::latin1(self.slice())
    }

    /// Number of bytes the UTF-16LE encoding of this string would occupy.
    pub(crate) fn utf16_byte_length(self) -> usize {
        if self.is_utf8() {
            return crate::strings::element_length_utf8_into_utf16(self.slice()) * 2;
        }
        if self.is_16bit() {
            return self.len * 2;
        }
        // Latin-1 → one UTF-16 code unit per byte.
        self.len * 2
    }

    /// Allocate a NUL-terminated UTF-8 copy.
    pub fn to_owned_slice_z(self) -> crate::ZBox {
        if self.is_utf8() {
            let mut v = self.slice().to_vec();
            v.push(0);
            return crate::ZBox::from_vec_with_nul(v);
        }
        let mut list = if self.is_16bit() {
            crate::strings::to_utf8_alloc(self.utf16_slice())
        } else {
            crate::strings::allocate_latin1_into_utf8_with_list(Vec::new(), 0, self.slice())
        };
        list.push(0);
        crate::ZBox::from_vec_with_nul(list)
    }

    /// First index whose code unit matches any byte in `chars`. The 16-bit
    /// branch narrows each unit to the Latin-1 range before comparing.
    pub fn index_of_any(self, chars: &[u8]) -> Option<usize> {
        if self.is_16bit() {
            self.utf16_slice()
                .iter()
                .position(|&c| c < 256 && chars.contains(&(c as u8)))
        } else {
            crate::strings::index_of_any(self.slice(), chars)
        }
    }

    /// Code unit at `i`, widened to `u16` regardless of encoding. Caller must
    /// ensure `i < self.len`.
    #[inline]
    pub fn char_at(self, i: usize) -> u16 {
        debug_assert!(i < self.len);
        if self.is_16bit() {
            self.utf16_slice()[i]
        } else {
            self.slice()[i] as u16
        }
    }

    /// Encoding-aware equality against ASCII bytes.
    pub fn eq_ascii(self, ascii: &[u8]) -> bool {
        debug_assert!(ascii.is_ascii(), "eq_ascii expects ASCII");
        if self.is_16bit() {
            return strings::eql_comptime_utf16(self.utf16_slice(), ascii);
        }
        self.slice() == ascii
    }

    /// Encoding-aware ASCII prefix check.
    pub fn starts_with_ascii(self, ascii: &[u8]) -> bool {
        debug_assert!(ascii.is_ascii(), "starts_with_ascii expects ASCII");
        if self.is_16bit() {
            let s = self.utf16_slice();
            return s.len() >= ascii.len() && s.iter().zip(ascii).all(|(&c, &a)| c == u16::from(a));
        }
        self.slice().starts_with(ascii)
    }

    /// Encoding-aware equality.
    pub(crate) fn eql(self, other: EncodedSlice<'_>) -> bool {
        if self.len == 0 || other.len == 0 {
            return self.len == other.len;
        }
        let l16 = self.is_16bit();
        let r16 = other.is_16bit();
        if l16 && r16 {
            return self.utf16_slice() == other.utf16_slice();
        }
        if !l16 && !r16 {
            return self.slice() == other.slice();
        }
        // Mixed encoding — go through the UTF-8 view.
        self.to_utf8().slice() == other.to_utf8().slice()
    }

    /// `Display`-format into `buf`, NUL-terminate, and return the borrowed
    /// `&ZStr`. Errors if the formatted output (plus NUL) would not fit.
    pub fn slice_z_buf(self, buf: &mut crate::PathBuffer) -> crate::CrateResult<&ZStr> {
        use std::io::Write as _;
        let buf_slice: &mut [u8] = &mut buf[..];
        let start_len = buf_slice.len();
        let mut cursor: &mut [u8] = buf_slice;
        write!(cursor, "{}", self).map_err(|_| crate::CrateError::NoSpaceLeft)?;
        let written = start_len - cursor.len();
        if written >= buf.len() {
            return Err(crate::CrateError::NoSpaceLeft);
        }
        Ok(ZStr::nul_terminate(buf, written))
    }

    /// Re-wrap a sub-range of the underlying storage, preserving the
    /// UTF-8/16-bit tag bits.
    pub fn substring_with_len(self, start_index: usize, end_index: usize) -> Self {
        if self.is_16bit() {
            return Self::utf16(&self.utf16_slice()[start_index..end_index]);
        }
        let mut out = Self::latin1(&self.slice()[start_index..end_index]);
        if self.is_utf8() {
            out.mark(TAG_UTF8_BIT);
        }
        out
    }
    #[inline]
    pub fn substring(self, start_index: usize) -> Self {
        self.substring_with_len(start_index.min(self.len), self.len)
    }
    /// Clamp `len`, preserving the pointer (and its tag bits) verbatim.
    #[inline]
    pub fn trunc(self, len: usize) -> Self {
        Self::from_tagged_ptr(self.tagged_ptr(), self.len.min(len))
    }
    /// Borrowed-or-owned UTF-8: borrows when UTF-8-tagged or all-ASCII 8-bit,
    /// transcodes UTF-16 and Latin-1 with high bytes.
    #[inline]
    pub fn to_utf8(self) -> Utf8Bytes<'a> {
        if self.len == 0 {
            return Utf8Bytes::EMPTY;
        }
        if self.is_16bit() {
            return Utf8Bytes::Owned(crate::strings::to_utf8_alloc(self.utf16_slice()));
        }
        let bytes = self.slice();
        if !self.is_utf8() {
            // Non-UTF-8 = Latin-1; transcode if any byte ≥ 0x80.
            if let Some(v) = crate::strings::to_utf8_from_latin1(bytes) {
                return Utf8Bytes::Owned(v);
            }
        }
        Utf8Bytes::Borrowed(bytes)
    }

    /// Allocate a fresh UTF-8 `Vec<u8>` regardless of the source encoding.
    pub fn to_owned_slice(self) -> Vec<u8> {
        self.to_utf8().into_vec()
    }

    /// Copies the bytes into a fresh `WTF::StringImpl`.
    fn to_owned_string(self) -> String {
        if self.is_16bit() {
            String::clone_utf16(self.utf16_slice())
        } else if self.is_utf8() {
            String::clone_utf8(self.slice())
        } else {
            String::clone_latin1(self.slice())
        }
    }
}

/// UTF-8 bytes derived from a string: borrowed when the source is already
/// UTF-8 (incl. 8-bit all-ASCII), otherwise a transcoded copy, or a view kept
/// alive by the WTF-backed `String` it holds.
#[derive(Clone)]
pub enum Utf8Bytes<'a> {
    Borrowed(&'a [u8]),
    Owned(Vec<u8>),
    /// 8-bit all-ASCII `Tag::WTFStringImpl` string; the bytes are its buffer.
    Shared(String),
}
impl Default for Utf8Bytes<'_> {
    #[inline]
    fn default() -> Self {
        Self::EMPTY
    }
}
impl<'a> Utf8Bytes<'a> {
    pub const EMPTY: Self = Self::Borrowed(b"");
    /// Detach from any `'a` borrow: `Borrowed` is copied; `Owned`/`Shared`
    /// pass through.
    #[inline]
    pub fn into_owned(self) -> Utf8Bytes<'static> {
        match self {
            Self::Borrowed(b) => Utf8Bytes::Owned(b.to_vec()),
            Self::Owned(v) => Utf8Bytes::Owned(v),
            Self::Shared(s) => Utf8Bytes::Shared(s),
        }
    }
    #[inline]
    pub fn slice(&self) -> &[u8] {
        match self {
            Self::Borrowed(b) => b,
            Self::Owned(v) => v,
            Self::Shared(s) => s.as_wtf().latin1_slice(),
        }
    }
    /// Consume into an owned `Vec<u8>` — moves out the buffer if `Owned`,
    /// allocates a copy otherwise.
    pub fn into_vec(self) -> Vec<u8> {
        match self {
            Self::Owned(v) => v,
            other => other.slice().to_vec(),
        }
    }
    /// True iff the bytes are a transcoded/copied buffer rather than a view
    /// of the source string.
    #[inline]
    pub fn is_owned(&self) -> bool {
        matches!(self, Self::Owned(_))
    }
}
impl core::ops::Deref for Utf8Bytes<'_> {
    type Target = [u8];
    #[inline]
    fn deref(&self) -> &[u8] {
        self.slice()
    }
}
impl AsRef<[u8]> for Utf8Bytes<'_> {
    #[inline]
    fn as_ref(&self) -> &[u8] {
        self.slice()
    }
}

/// A UTF-8 view of `string`: `utf8` holds a transcoded copy when
/// `string` is not already UTF-8 (or when there is no `string`);
/// otherwise the bytes are read from `string` on demand.
#[derive(Clone, Default)]
pub struct Utf8WithString {
    utf8: Option<Vec<u8>>,
    string: String,
}

impl Utf8WithString {
    /// Wrap `string` (any encoding) only to hand it to JS via `into_parts`;
    /// `slice()` debug-asserts it is not called on a non-UTF-8 `string`.
    #[inline]
    pub fn js_only(string: String) -> Self {
        Self { utf8: None, string }
    }

    /// True iff the UTF-8 bytes are read straight out of a WTF-backed
    /// `string` (no transcoded copy).
    #[inline]
    pub fn is_shared(&self) -> bool {
        self.utf8.is_none() && self.string.tag == Tag::WTFStringImpl
    }

    /// The UTF-8 bytes.
    #[inline]
    pub fn slice(&self) -> &[u8] {
        if let Some(utf8) = &self.utf8 {
            return utf8;
        }
        debug_assert!(self.string.as_utf8().is_some());
        match self.string.tag {
            Tag::WTFStringImpl => self.string.as_wtf().latin1_slice(),
            Tag::EncodedSlice | Tag::StaticEncodedSlice => self.string.encoded().slice(),
            Tag::Dead | Tag::Empty | Tag::OutOfMemory => b"",
        }
    }

    /// Detach the UTF-8 bytes for storing: moves the transcoded copy out, or
    /// moves `string`'s ref into a `Shared` slice.
    pub fn into_utf8(self) -> Utf8Bytes<'static> {
        match self.utf8 {
            Some(utf8) => Utf8Bytes::Owned(utf8),
            None => self.string.into_utf8(),
        }
    }

    /// `(transcoded copy, string)`.
    pub fn into_parts(self) -> (Option<Vec<u8>>, String) {
        (self.utf8, self.string)
    }

    /// For handing the value to one work-pool job that is dropped back on
    /// the JS thread: keep a WTF-backed `string` only when it backs the bytes
    /// and is not an atom/symbol, otherwise own the bytes and drop it.
    pub fn make_thread_isolated(&mut self) {
        if self.string.tag != Tag::WTFStringImpl {
            return;
        }
        if self.utf8.is_none() {
            let wtf = self.string.as_wtf();
            // The job only reads the bytes and the deref happens on the JS thread, so a plain/substring impl may stay.
            if !wtf.is_atom() && !wtf.is_symbol() {
                return;
            }
            self.utf8 = Some(self.slice().to_vec());
        }
        self.string = String::EMPTY;
    }

    /// For a holder that may be dropped on any thread (a `Blob` store): the
    /// bytes end up owned by this value alone — the transcoded `utf8` if
    /// there is one (the WTF backing is dropped), else a
    /// [`String::thread_isolated_copy`] that is never handed to JS.
    pub fn thread_isolated_copy(self) -> Self {
        if self.string.tag != Tag::WTFStringImpl {
            return self;
        }
        let string = if self.utf8.is_some() {
            String::EMPTY
        } else {
            self.string.thread_isolated_copy()
        };
        Self {
            utf8: self.utf8,
            string,
        }
    }
}

// PORTING.md: ZStr/WStr are length-carrying NUL-terminated slices.
// bun_core re-exports these; we are the canonical home.
pub use crate::{WStr, ZStr};

pub use crate::StringPointer;

pub use mutable_string::MutableString;
pub use string_builder::StringBuilder;

// ──────────────────────────────────────────────────────────────────────────
// `encoding` — Node.js Buffer encoding tag. Self-contained.
// ──────────────────────────────────────────────────────────────────────────
pub mod encoding {
    #[repr(u8)]
    #[derive(Copy, Clone, PartialEq, Eq, Debug, Default)]
    pub enum Encoding {
        #[default]
        Utf8 = 0,
        Ucs2,
        Utf16le,
        Latin1,
        Ascii,
        Base64,
        Base64url,
        Hex,
        Buffer,
    }
}
pub use encoding::Encoding as NodeEncoding;

// ──────────────────────────────────────────────────────────────────────────
// `lexer` — identifier predicates. Thin `u32`-taking wrapper over the
// [`identifier`] two-stage Unicode tables (moved down from `bun_js_parser`).
// ──────────────────────────────────────────────────────────────────────────
pub mod lexer {
    #[inline]
    pub fn is_identifier_start(c: u32) -> bool {
        crate::string::identifier::is_identifier_start(c as i32)
    }
    #[inline]
    pub(crate) fn is_identifier_continue(c: u32) -> bool {
        crate::string::identifier::is_identifier_part(c as i32)
    }
    #[inline]
    pub fn is_identifier_part(c: u32) -> bool {
        is_identifier_continue(c)
    }
    pub use crate::string::identifier::{is_identifier, is_identifier_utf16};

    use crate::strings::{self, CodePoint};

    /// `peekUnicodeEscape`: the code point that the escape at `at`, a backslash, decodes to, and its
    /// length in bytes.
    #[cold]
    pub fn peek_unicode_escape(contents: &[u8], at: usize) -> Option<(CodePoint, usize)> {
        let t = &contents[at..];
        if t.get(1) != Some(&b'u') {
            return None;
        }
        let value = |digits: &[u8]| {
            digits.iter().fold(0u32, |v, &d| {
                v.saturating_mul(16).saturating_add(u32::from(
                    crate::fmt::hex_digit_value_u32(u32::from(d)).unwrap_or(0),
                ))
            })
        };
        if t.get(2) == Some(&b'{') {
            let n = t[3..].iter().take_while(|c| c.is_ascii_hexdigit()).count();
            if n == 0 || t.get(3 + n) != Some(&b'}') {
                return None;
            }
            let v = value(&t[3..3 + n]);
            (v <= 0x10FFFF).then_some((v as CodePoint, n + 4))
        } else {
            let d = t.get(2..6)?;
            d.iter()
                .all(u8::is_ascii_hexdigit)
                .then(|| (value(d) as CodePoint, 6))
        }
    }

    #[inline]
    pub const fn is_whitespace(codepoint: CodePoint) -> bool {
        // ECMAScript `WhiteSpace`: TAB VT FF SP ZWNBSP + Unicode Zs.
        matches!(codepoint, 0x0009 | 0x000B | 0x000C | 0x0020 | 0xFEFF)
            || strings::is_unicode_space_separator(codepoint as u32)
    }

    /// `IsWhiteSpaceSingleLine`: accepts two more code points than ECMAScript's WhiteSpace.
    pub fn is_white_space_single_line(codepoint: CodePoint) -> bool {
        is_whitespace(codepoint) || matches!(codepoint, 0x85 | 0x200B)
    }

    /// `IsWhiteSpaceLike`: that, or a line break.
    pub fn is_white_space_like(codepoint: CodePoint) -> bool {
        is_white_space_single_line(codepoint) || matches!(codepoint, 0x0A | 0x0D | 0x2028 | 0x2029)
    }

    /// `charAndSize`: the character at `at` and its length in bytes, 0 at the end. As in
    /// `utf8.DecodeRuneInString`, a byte that starts no valid UTF-8 sequence is U+FFFD
    /// (`utf8.RuneError`) with the length 1.
    #[inline]
    pub fn char_and_size(text: &[u8], at: usize) -> (CodePoint, usize) {
        match text.get(at) {
            None => (-1, 0),
            Some(&first) if first < 0x80 => (first as CodePoint, 1),
            Some(_) => {
                let sequence = &text[at..text.len().min(at + 4)];
                let valid = sequence.utf8_chunks().next().map_or("", |it| it.valid());
                match valid.chars().next() {
                    Some(c) => (c as CodePoint, c.len_utf8()),
                    None => (strings::UNICODE_REPLACEMENT as CodePoint, 1),
                }
            }
        }
    }

    /// `DecodeLastRuneInString`, and the offset where that character starts.
    pub fn last_char(text: &[u8]) -> (CodePoint, usize) {
        let start = text.iter().rposition(|&c| c & 0xC0 != 0x80).unwrap_or(0);
        match char_and_size(text, start) {
            (c, size) if start + size == text.len() => (c, start),
            _ => (strings::UNICODE_REPLACEMENT as CodePoint, text.len() - 1),
        }
    }

    /// End of the run of characters starting at `at` for which `is` returns true.
    pub fn end_of_run(text: &[u8], mut at: usize, is: impl Fn(CodePoint) -> bool) -> usize {
        loop {
            match char_and_size(text, at) {
                (c, size @ 1..) if is(c) => at += size,
                _ => return at,
            }
        }
    }

    /// `IsLineBreak` of the first character of `text`.
    pub fn starts_with_line_break(text: &[u8]) -> bool {
        matches!(text.first(), Some(b'\n' | b'\r'))
            || text.starts_with(b"\xE2\x80\xA8")
            || text.starts_with(b"\xE2\x80\xA9")
    }

    /// TypeScript's `IsIdentifierPart`. Its table has U+30FB and U+FF65, which are ID_Continue
    /// since Unicode 15.1 and which `is_identifier_part` leaves out on purpose
    /// (`ID_Continue_mistake` in misctools/gen-unicode-table.ts).
    #[inline]
    pub fn is_type_script_identifier_part(c: CodePoint) -> bool {
        is_identifier_part(c as u32) || matches!(c, 0x30FB | 0xFF65)
    }

    /// What is ID_Start for acorn 8.19 (Unicode 17) and not yet for `is_identifier_start` (Unicode
    /// 15.1), in ranges that include their ends.
    static RECENT_ID_START: &[(u32, u32)] = &[
        (0x558, 0x558),
        (0x58B, 0x58C),
        (0x88F, 0x88F),
        (0xC5C, 0xC5C),
        (0xCDC, 0xCDC),
        (0x1C89, 0x1C8A),
        (0x208F, 0x208F),
        (0x209D, 0x209F),
        (0xA7CB, 0xA7CF),
        (0xA7D2, 0xA7D2),
        (0xA7D4, 0xA7D4),
        (0xA7DA, 0xA7DD),
        (0xA7E2, 0xA7E2),
        (0xA7F1, 0xA7F1),
        (0xAB6C, 0xAB6D),
        (0x105C0, 0x105F3),
        (0x107BB, 0x107BF),
        (0x10940, 0x10959),
        (0x10D4A, 0x10D65),
        (0x10D6F, 0x10D85),
        (0x10EC2, 0x10EC7),
        (0x10ED9, 0x10EEE),
        (0x11380, 0x11389),
        (0x1138B, 0x1138B),
        (0x1138E, 0x1138E),
        (0x11390, 0x113B5),
        (0x113B7, 0x113B7),
        (0x113D1, 0x113D1),
        (0x113D3, 0x113D3),
        (0x11B0A, 0x11B0A),
        (0x11BC0, 0x11BE0),
        (0x11DB0, 0x11DDB),
        (0x11DF1, 0x11DF1),
        (0x1246F, 0x1246F),
        (0x12475, 0x1247F),
        (0x12550, 0x12686),
        (0x13460, 0x143FA),
        (0x16100, 0x1611D),
        (0x16D40, 0x16D6C),
        (0x16EA0, 0x16EB8),
        (0x16EBB, 0x16ED3),
        (0x16FF2, 0x16FF6),
        (0x187F8, 0x187FF),
        (0x18CD6, 0x18CDA),
        (0x18CFF, 0x18CFF),
        (0x18D09, 0x18D20),
        (0x18D80, 0x18DF2),
        (0x18E00, 0x19191),
        (0x191A0, 0x191D2),
        (0x1B123, 0x1B128),
        (0x1B168, 0x1B168),
        (0x1D6A6, 0x1D6A6),
        (0x1DF1F, 0x1DF24),
        (0x1DF2B, 0x1DF81),
        (0x1DF90, 0x1DF96),
        (0x1DFCD, 0x1DFFF),
        (0x1E5D0, 0x1E5ED),
        (0x1E5F0, 0x1E5F0),
        (0x1E6C0, 0x1E6DE),
        (0x1E6E0, 0x1E6E2),
        (0x1E6E4, 0x1E6E5),
        (0x1E6E7, 0x1E6ED),
        (0x1E6F0, 0x1E6F4),
        (0x1E6FE, 0x1E6FF),
        (0x2B73A, 0x2B73F),
        (0x2B81E, 0x2B81E),
        (0x2CEA2, 0x2CEAD),
        (0x323B0, 0x33479),
        (0x3D000, 0x3FC3F),
    ];

    /// The same for ID_Continue, without `RECENT_ID_START`.
    static RECENT_ID_CONTINUE: &[(u32, u32)] = &[
        (0x5C8, 0x5C9),
        (0x897, 0x897),
        (0xB53, 0xB54),
        (0x1ACF, 0x1AF0),
        (0x10D40, 0x10D49),
        (0x10D69, 0x10D6D),
        (0x10ECB, 0x10ECF),
        (0x10EF0, 0x10EFC),
        (0x113B8, 0x113C0),
        (0x113C2, 0x113C2),
        (0x113C5, 0x113C5),
        (0x113C7, 0x113CA),
        (0x113CC, 0x113D0),
        (0x113D2, 0x113D2),
        (0x113E1, 0x113E2),
        (0x116D0, 0x116E3),
        (0x11B60, 0x11B67),
        (0x11BF0, 0x11BF9),
        (0x11DE0, 0x11DE9),
        (0x11DF0, 0x11DF0),
        (0x11F5A, 0x11F5A),
        (0x1611E, 0x16139),
        (0x16D70, 0x16D79),
        (0x1CCF0, 0x1CCF9),
        (0x1D127, 0x1D128),
        (0x1D250, 0x1D252),
        (0x1D25B, 0x1D25C),
        (0x1D25F, 0x1D25F),
        (0x1D280, 0x1D281),
        (0x1E5EE, 0x1E5EF),
        (0x1E5F1, 0x1E5FA),
        (0x1E6E3, 0x1E6E3),
        (0x1E6E6, 0x1E6E6),
        (0x1E6EE, 0x1E6EF),
        (0x1E6F5, 0x1E6F5),
    ];

    fn is_in_ranges(ranges: &[(u32, u32)], c: u32) -> bool {
        let after = ranges.partition_point(|range| range.0 <= c);
        after > 0 && c <= ranges[after - 1].1
    }

    /// Whether only a parser that knows a Unicode version after 15.1 lets `c` start an identifier.
    #[cold]
    pub fn is_recent_identifier_start(c: CodePoint) -> bool {
        c >= 0x558 && is_in_ranges(RECENT_ID_START, c as u32)
    }

    /// The same for a character that continues an identifier.
    #[cold]
    pub fn is_recent_identifier_part(c: CodePoint) -> bool {
        c >= 0x558
            && (is_in_ranges(RECENT_ID_START, c as u32)
                || is_in_ranges(RECENT_ID_CONTINUE, c as u32))
    }

    /// `scanIdentifierParts`: the end of the identifier that continues at `at`. Of any identifier
    /// that some parser has accepted.
    pub fn scan_identifier_parts(text: &[u8], mut at: usize) -> usize {
        let is_part = |c| is_type_script_identifier_part(c) || is_recent_identifier_part(c);
        loop {
            at = end_of_run(text, at, is_part);
            if text.get(at) != Some(&b'\\') {
                return at;
            }
            match peek_unicode_escape(text, at) {
                Some((c, len)) if is_part(c) => at += len,
                _ => return at,
            }
        }
    }
}

pub mod lexer_tables {
    crate::comptime_string_map! {
        /// The 9 strict-mode reserved words (ES2015 §11.6.2.2) mapped to the
        /// underscore-prefixed replacement used by
        /// `MutableString::ensure_valid_identifier` to mangle a name that is
        /// already a syntactically valid identifier but would collide with a
        /// strict-mode reserved word. Single source of truth —
        /// [`STRICT_MODE_RESERVED_WORDS`], [`is_strict_mode_reserved_word`],
        /// and [`strict_mode_reserved_word_remap`] all derive from it.
        static STRICT_MODE_RESERVED_WORD_REMAP: &'static [u8] = {
            b"implements" => b"_implements",
            b"interface" => b"_interface",
            b"let" => b"_let",
            b"package" => b"_package",
            b"private" => b"_private",
            b"protected" => b"_protected",
            b"public" => b"_public",
            b"static" => b"_static",
            b"yield" => b"_yield",
        };
    }

    /// The 9 strict-mode reserved words as a plain array, for callers that
    /// only need `.len()` / `.iter()`.
    pub const STRICT_MODE_RESERVED_WORDS: [&[u8]; 9] = {
        let entries = __ComptimeStringMap_STRICT_MODE_RESERVED_WORD_REMAP::ENTRIES;
        assert!(entries.len() == 9);
        let mut out: [&[u8]; 9] = [&[]; 9];
        let mut i = 0;
        while i < out.len() {
            out[i] = entries[i].0;
            i += 1;
        }
        out
    };

    /// Hot-path strict-mode reserved-word membership check.
    #[inline]
    pub fn is_strict_mode_reserved_word(s: &[u8]) -> bool {
        STRICT_MODE_RESERVED_WORD_REMAP.contains_key(s)
    }

    /// Underscore-prefixed replacement for a strict-mode reserved word
    /// (`b"let"` → `b"_let"`); `None` for any other input.
    #[inline]
    pub fn strict_mode_reserved_word_remap(s: &[u8]) -> Option<&'static [u8]> {
        STRICT_MODE_RESERVED_WORD_REMAP.get(s).copied()
    }
}

/// Process-wide WTF::StringImpl character-count cap, exported for C++ as
/// `Bun__stringSyntheticAllocationLimit`. The value lives here (not `bun_jsc`)
/// because [`String::max_length`] / `create_external*` need it without an
/// upward dep; `bun_jsc::VirtualMachine` writes it during init / via the
/// `setSyntheticAllocationLimitForTesting` hook.
#[unsafe(export_name = "Bun__stringSyntheticAllocationLimit")]
pub static STRING_ALLOCATION_LIMIT: AtomicUsize = AtomicUsize::new(u32::MAX as usize);

/// Mirror of `WTF::StringImpl::MaxLength` (`INT32_MAX`), which C++ enforces
/// with `RELEASE_ASSERT` in the `StringImplShape` constructors.
pub const WTF_STRING_MAX_LENGTH: usize = i32::MAX as usize;

// ──────────────────────────────────────────────────────────────────────────
// move-in: printer (MOVE_DOWN ← `bun_js_printer`)
//
// Self-contained string-quoting helpers used by `strings::format_escapes`,
// `bun_sourcemap::Chunk` (JSON serialization), and `bun_ast::Expr`.
// Breaking the `bun_js_printer → bun_sourcemap` cycle by hosting the
// pure-string `quoteForJSON` here.
// ──────────────────────────────────────────────────────────────────────────
pub mod printer {
    use core::mem::MaybeUninit;

    use bun_simdutf_sys::simdutf::{self, WithUtf8Len};

    use crate::string::immutable::{self as strings, Encoding as StrEncoding};
    use crate::string::mutable_string::MutableString;
    use crate::vec::BorrowedBuf;

    use crate::fmt::{hex_byte_lower, hex2_upper, hex4_upper};

    pub const FIRST_ASCII: u32 = 0x20;
    pub const LAST_ASCII: u32 = 0x7E;
    pub const FIRST_HIGH_SURROGATE: u32 = 0xD800;
    pub const LAST_LOW_SURROGATE: u32 = 0xDFFF;

    /// Encode a BMP code unit (`c <= 0xFFFF`, including lone surrogates) as the
    /// 6-byte sequence `\uHHHH` (uppercase hex). Caller feeds the result to its
    /// own byte sink.
    #[inline]
    pub const fn bmp_escape(c: u32) -> [u8; 6] {
        let h = hex4_upper(c as u16);
        [b'\\', b'u', h[0], h[1], h[2], h[3]]
    }

    /// Encode a supplementary code point (`c > 0xFFFF`) as a 12-byte UTF-16
    /// surrogate-pair `\uHHHH\uHHHH` escape (uppercase hex).
    #[inline]
    pub const fn surrogate_pair_escape(c: u32) -> [u8; 12] {
        let [lo, hi] = crate::strings::encode_surrogate_pair(c);
        let l = hex4_upper(lo);
        let h = hex4_upper(hi);
        [
            b'\\', b'u', l[0], l[1], l[2], l[3], b'\\', b'u', h[0], h[1], h[2], h[3],
        ]
    }

    /// Byte-sink alias so `write_pre_quoted_string` works for `Vec<u8>`,
    /// `MutableString`, and any other `crate::io::Write` sink.
    pub use crate::io::Write as PrinterWriter;

    #[inline]
    fn can_print_without_escape(c: i32, ascii_only: bool) -> bool {
        if c <= LAST_ASCII as i32 {
            c >= FIRST_ASCII as i32
                && c != b'\\' as i32
                && c != b'"' as i32
                && c != b'\'' as i32
                && c != b'`' as i32
                && c != b'$' as i32
        } else {
            !ascii_only
                && c != 0xFEFF
                && c != 0x2028
                && c != 0x2029
                && (c < FIRST_HIGH_SURROGATE as i32 || c > LAST_LOW_SURROGATE as i32)
        }
    }

    const MALFORMED: i32 = -1;

    #[derive(Clone, Copy, PartialEq, Eq)]
    pub enum StringSyntax {
        Json,
        Js { quote_char: u8 },
    }

    /// Same algorithm as `bun_js_printer::write_pre_quoted_string`, except malformed UTF-8 becomes U+FFFD.
    /// PERF: (syntax, ascii_only, encoding) are runtime params —
    /// profile if it shows up on a hot path.
    pub fn write_pre_quoted_string<W: PrinterWriter + ?Sized>(
        text_in: &[u8],
        writer: &mut W,
        syntax: StringSyntax,
        ascii_only: bool,
        encoding: StrEncoding,
    ) -> crate::CrateResult<()> {
        let json = syntax == StringSyntax::Json;
        let quote_char = match syntax {
            StringSyntax::Json => b'"',
            StringSyntax::Js { quote_char } => quote_char,
        };
        // utf16 view over the same bytes (only used when encoding == Utf16).
        // Callers pass 2-byte-aligned even-length input for Utf16; `cast_slice`
        // panics (rather than UB) if that contract is violated.
        let text16: &[u16] = if encoding == StrEncoding::Utf16 {
            crate::cast_slice::<u8, u16>(text_in)
        } else {
            &[]
        };
        let n: usize = if encoding == StrEncoding::Utf16 {
            text16.len()
        } else {
            text_in.len()
        };
        let mut i: usize = 0;

        while i < n {
            let width: u8 = match encoding {
                StrEncoding::Latin1 | StrEncoding::Ascii | StrEncoding::Utf16 => 1,
                StrEncoding::Utf8 => strings::wtf8_byte_sequence_length_with_invalid(text_in[i]),
            };
            let clamped_width = (width as usize).min(n.saturating_sub(i));
            let c: i32 = match encoding {
                StrEncoding::Utf8 => {
                    if width == 1 {
                        // width 1 with a byte >= 0x80 is a stray continuation byte or an invalid lead.
                        if text_in[i] >= 0x80 {
                            MALFORMED
                        } else {
                            text_in[i] as i32
                        }
                    } else {
                        let mut buf = [0u8; 4];
                        buf[..clamped_width].copy_from_slice(&text_in[i..i + clamped_width]);
                        strings::decode_wtf8_rune_t::<i32>(buf, width, MALFORMED)
                    }
                }
                StrEncoding::Ascii => {
                    debug_assert!(text_in[i] <= 0x7F);
                    text_in[i] as i32
                }
                StrEncoding::Latin1 => text_in[i] as i32,
                StrEncoding::Utf16 => text16[i] as i32,
            };

            if c == MALFORMED {
                if ascii_only {
                    writer.write_all(&bmp_escape(0xFFFD))?;
                } else {
                    writer.write_all("\u{FFFD}".as_bytes())?;
                }
                // One byte, not `width`, so the bytes after a truncated sequence survive.
                i += 1;
                continue;
            }

            if can_print_without_escape(c, ascii_only) {
                match encoding {
                    StrEncoding::Ascii | StrEncoding::Utf8 => {
                        let remain = &text_in[i + clamped_width..];
                        if let Some(j) = strings::index_of_needs_escape_for_java_script_string(
                            remain, quote_char,
                        ) {
                            writer.write_all(&text_in[i..i + clamped_width])?;
                            i += clamped_width;
                            writer.write_all(&remain[..j as usize])?;
                            i += j as usize;
                        } else {
                            writer.write_all(&text_in[i..])?;
                            break;
                        }
                    }
                    StrEncoding::Latin1 | StrEncoding::Utf16 => {
                        let mut cp = [0u8; 4];
                        let cp_len = strings::encode_wtf8_rune(&mut cp, c as u32);
                        writer.write_all(&cp[..cp_len])?;
                        i += clamped_width;
                    }
                }
                continue;
            }

            match c {
                0x07 => {
                    writer.write_all(if json { b"\\u0007" } else { b"\\x07" })?;
                    i += 1;
                }
                0x08 => {
                    writer.write_all(b"\\b")?;
                    i += 1;
                }
                0x0C => {
                    writer.write_all(b"\\f")?;
                    i += 1;
                }
                0x0A => {
                    writer.write_all(if quote_char == b'`' { b"\n" } else { b"\\n" })?;
                    i += 1;
                }
                0x0D => {
                    writer.write_all(b"\\r")?;
                    i += 1;
                }
                0x0B => {
                    writer.write_all(if json { b"\\u000B" } else { b"\\v" })?;
                    i += 1;
                }
                0x5C => {
                    writer.write_all(b"\\\\")?;
                    i += 1;
                }
                0x22 => {
                    writer.write_all(if quote_char == b'"' { b"\\\"" } else { b"\"" })?;
                    i += 1;
                }
                0x27 => {
                    writer.write_all(if quote_char == b'\'' { b"\\'" } else { b"'" })?;
                    i += 1;
                }
                0x60 => {
                    writer.write_all(if quote_char == b'`' { b"\\`" } else { b"`" })?;
                    i += 1;
                }
                0x24 => {
                    if quote_char == b'`' {
                        let next_is_brace = match encoding {
                            StrEncoding::Utf16 => i + 1 < n && text16[i + 1] == b'{' as u16,
                            _ => i + 1 < n && text_in[i + 1] == b'{',
                        };
                        writer.write_all(if next_is_brace { b"\\$" } else { b"$" })?;
                    } else {
                        writer.write_all(b"$")?;
                    }
                    i += 1;
                }
                0x09 => {
                    writer.write_all(if quote_char == b'`' { b"\t" } else { b"\\t" })?;
                    i += 1;
                }
                _ => {
                    i += width as usize;
                    if c <= 0xFF && !json {
                        let h = hex2_upper(c as u8);
                        writer.write_all(&[b'\\', b'x', h[0], h[1]])?;
                    } else if c <= 0xFFFF {
                        writer.write_all(&bmp_escape(c as u32))?;
                    } else {
                        writer.write_all(&surrogate_pair_escape(c as u32))?;
                    }
                }
            }
        }
        Ok(())
    }

    /// The bytes of UTF-8 that [`write_json_string_utf16`] writes as they are: all but the C0 controls, `"` and `\`.
    static JSON_PLAIN: strings::ByteSet =
        strings::ByteSet::new(&[0x20..=0x21, 0x23..=0x5B, 0x5D..=0xFF]);

    /// What [`write_json_string_utf16`] writes for a byte of UTF-8: the bytes from the low end, their count on top.
    static JSON_BYTES: [u64; 256] = {
        let mut table = [0; 256];
        let mut byte = 0;
        while byte < table.len() {
            let short = match byte as u8 {
                0x08 => b'b',
                0x09 => b't',
                0x0A => b'n',
                0x0C => b'f',
                0x0D => b'r',
                b'"' | b'\\' => byte as u8,
                _ => 0,
            };
            let [a, b, c, d, e, f] = bmp_escape(byte as u32);
            table[byte] = u64::from_le_bytes(if short != 0 {
                [b'\\', short, 0, 0, 0, 0, 0, 2]
            } else if byte < 0x20 {
                [a, b, c, d, e, f, 0, 6]
            } else {
                [byte as u8, 0, 0, 0, 0, 0, 0, 1]
            });
            byte += 1;
        }
        table
    };

    /// Writes the [`JSON_BYTES`] entry of `byte` at `out[len..]`, which needs 8 free bytes, and returns its length.
    #[inline(always)]
    fn json_byte(out: &mut [u8], len: usize, byte: u8) -> usize {
        let entry = JSON_BYTES[usize::from(byte)];
        out[len..len + 8].copy_from_slice(&entry.to_le_bytes());
        (entry >> 56) as usize
    }

    /// Unpaired surrogates this close go a unit at a time: a transcoder call for each stretch between two costs more.
    const NEAR: usize = 16;

    /// How many bytes of UTF-8 go through [`JSON_BYTES`] at a time.
    const BLOCK: usize = 16;

    /// Where to end a part of about `len` units at the start of `text`: no surrogate pair is cut in two.
    fn cut_utf16(text: &[u16], len: usize) -> usize {
        debug_assert!(len > 0);
        match text.get(len - 1..=len) {
            Some(&[lead, trail]) if strings::decode_surrogate_pair(lead, trail).is_some() => {
                len - 1
            }
            _ => len.min(text.len()),
        }
    }

    /// The pieces of a quoted string on their way to the writer, which gets a buffer of them in one call.
    struct JsonPieces<'a> {
        writer: &'a mut dyn PrinterWriter,
        buffer: &'a mut [u8],
        len: usize,
    }

    impl JsonPieces<'_> {
        /// Room for a piece. Pieces are whole characters, so each buffer is UTF-8 alone, as a `fmt::Write` needs.
        fn reserve(&mut self, room: usize) -> crate::CrateResult<()> {
            if self.buffer.len() - self.len < room {
                self.flush()?;
            }
            Ok(())
        }

        fn flush(&mut self) -> crate::CrateResult<()> {
            self.writer.write_all(&self.buffer[..self.len])?;
            self.len = 0;
            Ok(())
        }

        fn push(&mut self, piece: &[u8]) -> crate::CrateResult<()> {
            debug_assert!(strings::is_valid_utf8(piece));
            self.reserve(piece.len())?;
            self.buffer[self.len..self.len + piece.len()].copy_from_slice(piece);
            self.len += piece.len();
            Ok(())
        }

        /// At most `BLOCK` bytes of whole characters through [`JSON_BYTES`]. Returns how many bytes longer they get.
        fn push_block(&mut self, text: &[u8]) -> crate::CrateResult<usize> {
            debug_assert!(text.len() <= BLOCK && strings::is_valid_utf8(text));
            // A byte is at most six, and `json_byte` writes eight at a time.
            self.reserve(BLOCK * 6 + 8)?;
            let start = self.len;
            for &byte in text {
                self.len += json_byte(self.buffer, self.len, byte);
            }
            Ok(self.len - start - text.len())
        }

        /// `text` is UTF-8.
        fn push_escaped(&mut self, mut text: &[u8]) -> crate::CrateResult<()> {
            // A block of the table that grows by less than this ends a turn through the table.
            let mut dense = 2;
            while !text.is_empty() {
                let plain = JSON_PLAIN.prefix_len(text);
                if plain >= BLOCK || plain == text.len() {
                    // A long run with no escape is copied as it is. Then come the escapes at its end, often one.
                    self.push(&text[..plain])?;
                    text = &text[plain..];
                    let is_escape = |byte: &&u8| !JSON_PLAIN.contains(**byte);
                    let escapes = text.iter().take(BLOCK).take_while(is_escape).count();
                    if escapes > 0 {
                        self.push_block(&text[..escapes])?;
                        text = &text[escapes..];
                    }
                    dense = 2;
                    continue;
                }
                // An escape is near: the table beats a search per short run, while a block grows by `dense` bytes.
                loop {
                    let head = strings::truncate_to_char_boundary(text, BLOCK);
                    let longer = self.push_block(head)?;
                    text = &text[head.len()..];
                    if text.is_empty() || longer < dense {
                        break;
                    }
                }
                // No long run since the last turn, as in short lines: now one escape in a block is dense enough.
                dense = 1;
            }
            Ok(())
        }

        /// Near an unpaired surrogate: a unit at a time until `NEAR` in a row have none. Returns the units taken.
        fn push_units(&mut self, text: &[u16]) -> crate::CrateResult<usize> {
            let (mut at, mut clean) = (0, 0);
            while at < text.len() && clean < NEAR {
                // What a unit is written as is at most six bytes, and `json_byte` writes eight at a time.
                self.reserve(8)?;
                if text[at] < 0x80 {
                    self.len += json_byte(self.buffer, self.len, text[at] as u8);
                    at += 1;
                    clean += 1;
                    continue;
                }
                let (code_point, width) = strings::decode_wtf16_raw(&text[at..]);
                at += usize::from(width);
                if matches!(code_point, 0xD800..=0xDFFF) {
                    let [high, low] = (code_point as u16).to_be_bytes().map(hex_byte_lower);
                    self.buffer[self.len..self.len + 6]
                        .copy_from_slice(&[b'\\', b'u', high[0], high[1], low[0], low[1]]);
                    self.len += 6;
                    clean = 0;
                } else {
                    let mut bytes = [0; 4];
                    let encoded = strings::encode_wtf8_rune(&mut bytes, code_point);
                    self.buffer[self.len..self.len + 4].copy_from_slice(&bytes);
                    self.len += encoded;
                    clean += usize::from(width);
                }
            }
            Ok(at)
        }

        fn push_utf16(&mut self, text: &[u16]) -> crate::CrateResult<()> {
            const CHUNK: usize = 256;
            // A unit is at most three bytes of UTF-8.
            let mut chunk = [MaybeUninit::<u8>::uninit(); CHUNK * 3];
            let mut rest = text;
            let mut limit = CHUNK;
            while !rest.is_empty() {
                let (units, tail) = rest.split_at(cut_utf16(rest, limit));
                limit = CHUNK;
                let mut utf8 = BorrowedBuf::from(&mut chunk[..]);
                let input = WithUtf8Len::utf16_worst_case(units, utf8.capacity())
                    .expect("a chunk fits its buffer");
                let result =
                    simdutf::convert::utf16::to::utf8::with_errors::le(input, utf8.unfilled());
                if result.is_successful() {
                    self.push_escaped(utf8.filled())?;
                    rest = tail;
                } else if result.count >= NEAR {
                    // `count` is the index of an unpaired surrogate. What is before it is well formed.
                    limit = result.count;
                } else {
                    let taken = self.push_units(rest)?;
                    rest = &rest[taken..];
                }
            }
            Ok(())
        }
    }

    /// Quotes `text`: units up to U+00FF as the Latin-1 JSON arm of [`write_pre_quoted_string`], others as `JSON.stringify`.
    #[inline(never)]
    pub fn write_json_string_utf16(
        text: &[u16],
        writer: &mut dyn PrinterWriter,
    ) -> crate::CrateResult<()> {
        // 32 KB at a time: a descriptor's writer passes a write that large straight on, so few write(2) for long text.
        crate::fmt::with_shared_temp_buffer(|buffer| {
            let mut pieces = JsonPieces {
                writer,
                buffer,
                len: 0,
            };
            pieces.push(b"\"")?;
            pieces.push_utf16(text)?;
            pieces.push(b"\"")?;
            pieces.flush()
        })
    }

    /// `JSON.stringify(text)`, appended to `out`, byte for byte as JavaScript writes it. Unlike
    /// [`quote_for_json`]: `\u001f` has lower case, and U+2028, U+2029 and U+FEFF stay as they are.
    /// `text` is WTF-8: half a surrogate pair becomes `\udXXX`, malformed UTF-8 becomes U+FFFD.
    pub fn json_stringify(text: &[u8], out: &mut Vec<u8>) {
        out.reserve(text.len() + 2);
        out.push(b'"');
        let mut rest = text;
        while let Some(at) = strings::index_of_needs_escape_for_java_script_string(rest, b'"') {
            let (plain, from) = rest.split_at(at as usize);
            out.extend_from_slice(plain);
            let byte = from[0];
            let mut taken = 1;
            match byte {
                b'"' | b'\\' => out.extend_from_slice(&[b'\\', byte]),
                0x08 => out.extend_from_slice(b"\\b"),
                0x0C => out.extend_from_slice(b"\\f"),
                b'\n' => out.extend_from_slice(b"\\n"),
                b'\r' => out.extend_from_slice(b"\\r"),
                b'\t' => out.extend_from_slice(b"\\t"),
                0..0x20 => {
                    let [high, low] = hex_byte_lower(byte);
                    out.extend_from_slice(&[b'\\', b'u', b'0', b'0', high, low]);
                }
                0x20..0x80 => out.push(byte),
                _ => {
                    let width = strings::wtf8_byte_sequence_length_with_invalid(byte);
                    let len = (width as usize).min(from.len());
                    let mut sequence = [0u8; 4];
                    sequence[..len].copy_from_slice(&from[..len]);
                    let c = match width {
                        1 => MALFORMED,
                        _ => strings::decode_wtf8_rune_t::<i32>(sequence, width, MALFORMED),
                    };
                    match c {
                        MALFORMED => out.extend_from_slice("\u{FFFD}".as_bytes()),
                        0xD800..=0xDFFF => {
                            let [high, low] = (c as u16).to_be_bytes().map(hex_byte_lower);
                            out.extend_from_slice(&[b'\\', b'u', high[0], high[1], low[0], low[1]]);
                            taken = len;
                        }
                        _ => {
                            out.extend_from_slice(&from[..len]);
                            taken = len;
                        }
                    }
                }
            }
            rest = &from[taken..];
        }
        out.extend_from_slice(rest);
        out.push(b'"');
    }

    /// [`json_stringify`] into a new `Vec`.
    pub fn json_stringify_alloc(text: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        json_stringify(text, &mut out);
        out
    }

    /// Port of `js_printer.quoteForJSON`. MOVE_DOWN so `bun_sourcemap` /
    /// `bun_js_parser` can call it without depending on `bun_js_printer`.
    pub fn quote_for_json(
        text: &[u8],
        bytes: &mut MutableString,
        ascii_only: bool,
    ) -> crate::CrateResult<()> {
        // PERF: consider pre-growing via an estimated UTF-8 length — profile if it shows up on a hot path.
        bytes.append_char(b'"')?;
        write_pre_quoted_string(
            text,
            bytes,
            StringSyntax::Json,
            ascii_only,
            StrEncoding::Utf8,
        )?;
        bytes.append_char(b'"').expect("unreachable");
        Ok(())
    }
}
pub use printer::quote_for_json;

// ──────────────────────────────────────────────────────────────────────────
// Top-level free helpers.
// ──────────────────────────────────────────────────────────────────────────

pub use crate::ffi::slice_to_nul;

// Re-export `wtf::parse_double` at crate root (callers spell it `bun_core::parse_double`).
pub use wtf::parse_double;
