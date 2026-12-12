//! Single-macro crate for the Nomicon "opaque extern type" pattern.
//!
//! Every C/C++ handle type that Rust only ever observes by pointer wants the
//! same body:
//!
//! ```ignore
//! #[repr(C)]
//! pub struct Foo {
//!     _p: ::core::cell::UnsafeCell<[usize; 0]>,
//!     _m: ::core::marker::PhantomData<(*mut u8, ::core::marker::PhantomPinned)>,
//! }
//! ```
//!
//! which buys, in one shot:
//!
//! * `UnsafeCell<[usize; 0]>` → the type is **`!Freeze`**, so a `&Foo` does
//!   *not* assert immutability of the (foreign-owned) pointee. The C side
//!   routinely mutates through both `const T*` and `T*`; without `UnsafeCell`,
//!   deriving a `*mut` from `&Foo` and letting FFI write through it is UB
//!   under Stacked Borrows. It also drops the `readonly`/`noalias` LLVM
//!   attributes from `&Foo` parameters, so the reference is ABI-identical to
//!   a bare non-null pointer — letting `extern "C"` shims that take only the
//!   handle (plus value types) be declared `safe fn`.
//! * `PhantomData<*mut u8>` → **`!Send` + `!Sync`** by default. Callers that
//!   know the foreign object is thread-safe opt back in with an explicit
//!   `unsafe impl Send/Sync for Foo {}` next to the macro call.
//! * `PhantomPinned` → **`!Unpin`**: the foreign object's address is its
//!   identity; it must never be moved by Rust.
//! * `[usize; 0]` → zero-sized, and pointer-aligned so that LLVM can remove checks of a pointer's low tag bits.
#![no_std]

/// Declare one or more opaque FFI handle types. See the [crate] docs for the
/// auto-trait / ABI rationale.
///
/// ```ignore
/// bun_opaque::opaque_handle! {
///     pub struct Foo;
/// }
/// ```
///
/// Every generated type gets an `as_mut_ptr(&self) -> *mut Self` accessor that
/// derives an interior-mutable FFI pointer from a shared borrow; prefer it over
/// reaching into `_p` directly.
/// A `&Foo` implies a live object, so this crate has no safe way to create one from a raw pointer.
#[macro_export]
macro_rules! opaque_handle {
    ($( $(#[$m:meta])* $v:vis struct $name:ident; )+) => {$(
        $(#[$m])*
        #[repr(C)]
        $v struct $name {
            _p: ::core::cell::UnsafeCell<[usize; 0]>,
            _m: ::core::marker::PhantomData<(*mut u8, ::core::marker::PhantomPinned)>,
        }
        impl $name {
            /// `&self → *mut Self` for FFI calls that take a non-const handle.
            ///
            /// Sound because `_p: UnsafeCell<_>` sits at offset 0 of this
            /// `#[repr(C)]` ZST, so `UnsafeCell::get()` yields `self`'s own
            /// address with **write** provenance from a shared borrow — the
            /// sanctioned interior-mutability route, vs. the UB-under-Stacked-
            /// Borrows `&T as *const T as *mut T` cast. The C/C++ side may
            /// freely mutate the real allocation through the returned pointer;
            /// `&Self` covers zero Rust-visible bytes so cannot alias it.
            #[inline(always)]
            pub fn as_mut_ptr(&self) -> *mut Self {
                self._p.get().cast::<Self>()
            }
        }
    )+};
}

/// The owner of a handle, which `$free` releases on drop. `Option<$name>` is a nullable `$handle *`.
#[macro_export]
macro_rules! owned_handle {
    ($( $(#[$m:meta])* $v:vis $name:ident($handle:ident) => $(#[$f:meta])* $free:ident; )+) => {$(
        #[doc = ::core::concat!("Owns one `", ::core::stringify!($handle), "`.")]
        $(#[$m])*
        #[repr(transparent)]
        $v struct $name(::core::ptr::NonNull<$handle>);

        impl ::core::ops::Deref for $name {
            type Target = $handle;
            $(#[$f])*
            fn deref(&self) -> &$handle {
                // SAFETY: only C and the invoking module make one, of a handle that nothing frees
                // while it has this owner.
                unsafe { self.0.as_ref() }
            }
        }

        impl ::core::ops::Drop for $name {
            $(#[$f])*
            fn drop(&mut self) {
                // SAFETY: as in `deref`. What it owns is released once, here.
                unsafe { $free(self.0.as_ptr()) }
            }
        }
    )+};
}

// ───────────────────────────────────────────────────────────────────────────
// FFI layout assertions
// ───────────────────────────────────────────────────────────────────────────

/// Compile-time-fail if `size_of::<$T>() != $size` or
/// `align_of::<$T>() != $align`.
///
/// ```ignore
/// // Mirrors C++: static_assert(sizeof(BunString) == 24 && alignof == 8)
/// bun_opaque::assert_ffi_layout!(BunString, 24, 8);
///
/// // With per-field offset checks (catches field-order swaps that preserve
/// // total size — e.g. ParseTask.rs BunLogOptions level/line swap):
/// bun_opaque::assert_ffi_layout!(BunLogOptions, 80, 8; level @ 56, line @ 60);
///
/// // Cross-checked against a bindgen'd / codegen'd mirror struct instead of
/// // a literal — preferred when one exists:
/// bun_opaque::assert_ffi_layout!(OnBeforeParseArguments = bun_sys::c::OnBeforeParseArguments);
/// ```
///
/// The error message embeds both expected and actual values via
/// `concat!`/`stringify!` so a drift shows *what* changed, not just "false".
#[macro_export]
macro_rules! assert_ffi_layout {
    // literal size, align
    ($T:ty, $size:expr, $align:expr $(; $($field:ident @ $off:expr),+ $(,)?)?) => {
        const _: () = {
            ::core::assert!(
                ::core::mem::size_of::<$T>() == $size,
                concat!(
                    "FFI layout: size_of::<", stringify!($T), ">() != ", stringify!($size),
                    " — Rust struct drifted from C/C++ declaration"
                ),
            );
            ::core::assert!(
                ::core::mem::align_of::<$T>() == $align,
                concat!("FFI layout: align_of::<", stringify!($T), ">() != ", stringify!($align)),
            );
            $($(
                ::core::assert!(
                    ::core::mem::offset_of!($T, $field) == $off,
                    concat!(
                        "FFI layout: offset_of!(", stringify!($T), ", ",
                        stringify!($field), ") != ", stringify!($off)
                    ),
                );
            )+)?
        };
    };
    // mirror-type form: assert against a bindgen'd C struct
    ($T:ty = $Mirror:ty $(; $($field:ident),+ $(,)?)?) => {
        $crate::assert_ffi_layout!(
            $T,
            ::core::mem::size_of::<$Mirror>(),
            ::core::mem::align_of::<$Mirror>()
            $(; $($field @ ::core::mem::offset_of!($Mirror, $field)),+)?
        );
    };
}

/// Compile-time-fail if a `#[repr(<int>)]` enum's discriminant type is not the
/// width the C side expects. Catches `#[repr(u8)]` ↔ C `int` mismatches.
///
/// ```ignore
/// bun_opaque::assert_ffi_discr!(BufferEncodingType, u8);   // C++ is `enum class : uint8_t`
/// bun_opaque::assert_ffi_discr!(BunPluginTarget, u8; Bun = 0, Node = 1, Browser = 2);
/// ```
#[macro_export]
macro_rules! assert_ffi_discr {
    ($T:ty, $int:ty $(; $($var:ident = $val:expr),+ $(,)?)?) => {
        const _: () = {
            ::core::assert!(
                ::core::mem::size_of::<$T>() == ::core::mem::size_of::<$int>(),
                concat!(
                    "FFI discriminant: size_of::<", stringify!($T),
                    ">() != size_of::<", stringify!($int), ">()"
                ),
            );
            ::core::assert!(
                ::core::mem::align_of::<$T>() == ::core::mem::align_of::<$int>(),
                concat!(
                    "FFI discriminant: align_of::<", stringify!($T),
                    ">() != align_of::<", stringify!($int), ">()"
                ),
            );
            $($(
                ::core::assert!(
                    <$T>::$var as $int == $val,
                    concat!(
                        "FFI discriminant: ", stringify!($T), "::",
                        stringify!($var), " != ", stringify!($val)
                    ),
                );
            )+)?
        };
    };
}

/// `core`-only FFI slice/string primitives shared between `bun_core::ffi` and
/// the freestanding `bun_shim_impl` PE. Lives here (not `bun_core`) because
/// `bun_core` carries `#[no_mangle]` C-ABI exports that become unsatisfiable
/// link roots in a `#![no_std]`/`no_main` binary; this crate has none. Both
/// consumers re-spelled these primitives verbatim before this single audited
/// copy existed.
pub mod ffi {
    /// Count u16 code units up to (and
    /// excluding) the first NUL. Single audited funnel for the hand-rolled
    /// `while *p.add(n) != 0 { n += 1 }` loop that appeared at every
    /// `LPCWSTR` / `char16_t*` ingestion point (Windows path APIs, N-API
    /// `napi_create_string_utf16`, env-block
    /// scan). Adds a `debug_assert!(!p.is_null())` — same precondition as
    /// `CStr::from_ptr`.
    ///
    /// # Safety
    /// `p` must be non-null and point to a NUL-terminated u16 sequence
    /// readable up to and including the terminator. It can be unaligned.
    #[inline(always)]
    pub unsafe fn wcslen(p: *const u16) -> usize {
        debug_assert!(!p.is_null(), "ffi::wcslen: null pointer");
        let mut n = 0usize;
        // SAFETY: caller contract — non-null, NUL-terminated.
        while unsafe { p.add(n).read_unaligned() } != 0 {
            n += 1;
        }
        n
    }

    /// UTF-16 analogue of `cstr_bytes`: scan to NUL and borrow the code units
    /// as a `&[u16]`. Dominant shape at call sites.
    ///
    /// # Safety
    /// Same contract as [`wcslen`], and `p` is aligned; the returned borrow must not outlive the
    /// allocation backing `p`.
    #[inline(always)]
    pub unsafe fn wstr_units<'a>(p: *const u16) -> &'a [u16] {
        // SAFETY: forwarded to `wcslen`; `p[..len]` is readable per contract.
        unsafe { core::slice::from_raw_parts(p, wcslen(p)) }
    }

    /// Assemble `&[T]` from a raw `(ptr, len)` pair handed across the FFI
    /// boundary (C++ out-params, `extern "C"` callback args, `#[repr(C)]`
    /// struct fields). Unlike a bare `from_raw_parts`, tolerates the C
    /// convention of `(null, 0)` for an empty slice (Rust requires a
    /// non-null, aligned pointer even at `len == 0`).
    ///
    /// Prefer bare `core::slice::from_raw_parts` at hot sites where `ptr` is
    /// provably non-null (pointer-arith from `&self`, `NonNull::as_ptr()`).
    ///
    /// # Safety
    /// Callers must still wrap the call in `unsafe` and uphold the
    /// `from_raw_parts` contract: when `len > 0`, `ptr` must be non-null,
    /// aligned, and point to `len` initialized `T` valid for `'a`. `ptr` may
    /// be null only when `len == 0`.
    #[inline(always)]
    pub const unsafe fn slice<'a, T>(ptr: *const T, len: usize) -> &'a [T] {
        if ptr.is_null() {
            // Hard assert: a `(null, N>0)` pair was UB under bare
            // `from_raw_parts`; silently returning `&[]` here would mask the
            // contract violation in release and let callers iterate 0 times
            // when they expect N. Fail loudly instead.
            assert!(len == 0, "ffi::slice: null ptr with non-zero len");
            &[]
        } else {
            // SAFETY: caller contract above.
            unsafe { core::slice::from_raw_parts(ptr, len) }
        }
    }

    /// Mutable counterpart of [`slice`]. Same null-at-zero tolerance.
    ///
    /// # Safety
    /// Same as [`slice`], plus the caller must guarantee no other `&`/`&mut`
    /// to the range is live for `'a`.
    #[inline(always)]
    pub const unsafe fn slice_mut<'a, T>(ptr: *mut T, len: usize) -> &'a mut [T] {
        if ptr.is_null() {
            assert!(len == 0, "ffi::slice_mut: null ptr with non-zero len");
            &mut []
        } else {
            // SAFETY: caller contract above.
            unsafe { core::slice::from_raw_parts_mut(ptr, len) }
        }
    }
}
