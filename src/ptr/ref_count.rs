//! Intrusive reference counting (single-threaded and thread-safe) and
//! `RefPtr<T>`, the owning handle to one such ref.
//!
//! Each ref-count mixin is a pair of (embedded struct + trait the host
//! type implements). See `RefCounted` / `ThreadSafeRefCounted`.

use core::cell::Cell;
use core::marker::PhantomData;
use core::ptr::NonNull;
use core::sync::atomic::{AtomicU32, Ordering};

use bun_core::ThreadLock;

// ──────────────────────────────────────────────────────────────────────────
// Host-type traits (field projection + destructor)
// ──────────────────────────────────────────────────────────────────────────

/// `bun.meta.typeBaseName` — strip the module path (and the path inside any
/// leading generic segment) from a `core::any::type_name` string, returning a
/// subslice so the result stays `&'static str`.
/// `"a::b::Foo<c::Bar>"` → `"Foo<c::Bar>"`.
fn type_base_name(name: &'static str) -> &'static str {
    let bytes = name.as_bytes();
    let end = bun_core::strings::index_of_char_usize(bytes, b'<').unwrap_or(bytes.len());
    match bun_core::strings::last_index_of(&bytes[..end], b"::") {
        Some(i) => &name[i + 2..],
        None => name,
    }
}

/// Implemented by types that embed a [`RefCount`] field.
pub trait RefCounted: Sized {
    /// Defaults to the type basename.
    fn debug_name() -> &'static str {
        type_base_name(core::any::type_name::<Self>())
    }

    /// Locate the embedded `RefCount` field.
    ///
    /// # Safety
    /// `this` must be non-null, properly aligned, and in-bounds of an
    /// allocation large enough for `Self` — but it may point to
    /// **uninitialized** memory.
    ///
    /// Consequently, implementations MUST be pure raw-pointer field
    /// projections (`&raw mut (*this).field`): no reads through `this`, no
    /// creation of references (`&`/`&mut`) to `*this` or any of its fields,
    /// and no other side effects.
    unsafe fn get_ref_count(this: *mut Self) -> *mut RefCount<Self>;

    /// Called when the refcount reaches zero.
    ///
    /// # Safety
    /// `this` must point to a live `Self` with `raw_count == 0`.
    unsafe fn destructor(this: *mut Self);
}

/// Implemented by types that embed a [`ThreadSafeRefCount`] field.
pub trait ThreadSafeRefCounted: Sized {
    /// Defaults to the type basename.
    fn debug_name() -> &'static str {
        type_base_name(core::any::type_name::<Self>())
    }

    /// Locate the embedded `ThreadSafeRefCount` field.
    ///
    /// # Safety
    /// `this` must be non-null, properly aligned, and in-bounds of an
    /// allocation large enough for `Self` — but it may point to
    /// **uninitialized** memory.
    ///
    /// Consequently, implementations MUST be pure raw-pointer field
    /// projections (`&raw mut (*this).field`): no reads through `this`, no
    /// creation of references (`&`/`&mut`) to `*this` or any of its fields,
    /// and no other side effects.
    unsafe fn get_ref_count(this: *mut Self) -> *mut ThreadSafeRefCount<Self>;

    /// Called when the refcount reaches zero.
    ///
    /// # Safety
    /// `this` must point to a live `Self` with `raw_count == 0`.
    #[inline]
    unsafe fn destructor(this: *mut Self) {
        // Default: the allocation came from `heap::alloc` / `Box::into_raw`;
        // reclaim and drop. Override for pooled / arena-backed types.
        // SAFETY: caller contract — sole owner of a Box-allocated `Self`.
        drop(unsafe { Box::from_raw(this) });
    }
}

/// Unifying trait so `RefPtr<T>` works with either ref-count flavor.
pub trait AnyRefCounted: Sized {
    /// # Safety
    /// `this` must point to a live `Self`.
    unsafe fn rc_ref(this: *mut Self);
    /// # Safety
    /// `this` must point to a live `Self` and the caller must own one ref.
    unsafe fn rc_deref(this: *mut Self);
    /// # Safety
    /// `this` must point to a live `Self`.
    unsafe fn rc_has_one_ref(this: *const Self) -> bool;
    /// Debug-asserts the refcount has not already been destroyed.
    ///
    /// # Safety
    /// `this` must point to a live `Self`.
    #[inline]
    unsafe fn rc_assert_valid(_this: *const Self) {}
}

// ──────────────────────────────────────────────────────────────────────────
// JS-wrapper finalize → intrusive-refcount release
// ──────────────────────────────────────────────────────────────────────────

// ──────────────────────────────────────────────────────────────────────────
// RefCount (single-threaded, intrusive)
// ──────────────────────────────────────────────────────────────────────────

/// Add managed reference counting to a struct type. This implements a `ref()`
/// and `deref()` method to add to the struct itself. This mixin doesn't handle
/// memory management, but is very easy to integrate with `Box::new` + `drop`.
///
/// Avoid reference counting when an object only has one owner.
///
/// ```ignore
/// struct Thing {
///     ref_count: RefCount<Thing>,
///     other_field: u32,
/// }
/// impl RefCounted for Thing {
///     unsafe fn get_ref_count(this: *mut Self) -> *mut RefCount<Self> {
///         unsafe { &raw mut (*this).ref_count }
///     }
///     unsafe fn destructor(this: *mut Self) {
///         println!("deinit {}", unsafe { (*this).other_field });
///         drop(unsafe { heap::take(this) });
///     }
/// }
/// ```
pub struct RefCount<T: RefCounted> {
    raw_count: Cell<u32>,
    thread: ThreadLock,
    #[cfg(debug_assertions)]
    debug: DebugData,
    _phantom: PhantomData<*const T>,
}

impl<T: RefCounted> RefCount<T> {
    pub fn init() -> Self {
        Self {
            raw_count: Cell::new(1),
            thread: ThreadLock::init_locked_if_non_comptime(),
            #[cfg(debug_assertions)]
            debug: DebugData::empty(),
            _phantom: PhantomData,
        }
    }

    // interface implementation

    // `ref` is a Rust keyword; renamed to `ref_`.
    /// # Safety
    /// `self_` must point to a live `T`.
    pub unsafe fn ref_(self_: *mut T) {
        // SAFETY: caller contract
        let count = unsafe { &*T::get_ref_count(self_) };
        count.assert_valid();
        bun_core::scoped_log!(
            ref_count,
            "0x{:x}   ref {} -> {}:",
            self_ as usize,
            count.raw_count.get(),
            count.raw_count.get() + 1,
        );
        count.assert_single_threaded();
        count.raw_count.set(count.raw_count.get() + 1);
    }

    /// # Safety
    /// `self_` must point to a live `T`.
    pub unsafe fn deref(self_: *mut T) {
        // SAFETY: caller contract
        let count = unsafe { &*T::get_ref_count(self_) };
        count.assert_valid(); // Likely double deref.
        bun_core::scoped_log!(
            ref_count,
            "0x{:x} deref {} -> {}:",
            self_ as usize,
            count.raw_count.get(),
            count.raw_count.get() - 1,
        );
        count.assert_single_threaded();
        count.raw_count.set(count.raw_count.get() - 1);
        if count.raw_count.get() == 0 {
            #[cfg(debug_assertions)]
            count.debug.deinit();
            // SAFETY: raw_count == 0, sole owner
            unsafe { T::destructor(self_) };
        }
    }

    // utility functions

    pub fn has_one_ref(&self) -> bool {
        self.assert_single_threaded();
        self.raw_count.get() == 1
    }

    pub fn get(&self) -> u32 {
        self.raw_count.get()
    }

    /// The count is 0 after the destructor is called.
    pub fn assert_no_refs(&self) {
        assert!(self.raw_count.get() == 0);
    }

    fn assert_single_threaded(&self) {
        self.thread.lock_or_assert();
    }

    #[inline]
    pub fn assert_valid(&self) {
        #[cfg(debug_assertions)]
        self.debug.assert_valid();
    }
}

impl<T: RefCounted> AnyRefCounted for T {
    unsafe fn rc_ref(this: *mut Self) {
        // SAFETY: caller contract — `this` points to a live T
        unsafe { RefCount::<T>::ref_(this) }
    }
    unsafe fn rc_deref(this: *mut Self) {
        // SAFETY: caller contract — `this` points to a live T
        unsafe { RefCount::<T>::deref(this) }
    }
    unsafe fn rc_has_one_ref(this: *const Self) -> bool {
        // SAFETY: caller contract — `this` points to a live T
        unsafe { (*T::get_ref_count(this.cast_mut())).has_one_ref() }
    }
    unsafe fn rc_assert_valid(this: *const Self) {
        // SAFETY: caller contract — `this` points to a live T
        unsafe { (*T::get_ref_count(this.cast_mut())).assert_valid() }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// ThreadSafeRefCount (atomic, intrusive)
// ──────────────────────────────────────────────────────────────────────────

/// Add thread-safe reference counting to a struct type. This implements a
/// `ref()` and `deref()` method to add to the struct itself. This mixin doesn't
/// handle memory management, but is very easy to integrate with `Box::new` +
/// `drop`.
///
/// See [`RefCount`]'s comment for examples & best practices.
///
/// Avoid reference counting when an object only has one owner.
/// Avoid thread-safe reference counting when only one thread allocates and frees.
pub struct ThreadSafeRefCount<T: ThreadSafeRefCounted> {
    raw_count: AtomicU32,
    #[cfg(debug_assertions)]
    debug: DebugData,
    _phantom: PhantomData<fn() -> T>,
}

impl<T: ThreadSafeRefCounted> ThreadSafeRefCount<T> {
    pub fn init() -> Self {
        Self {
            raw_count: AtomicU32::new(1),
            #[cfg(debug_assertions)]
            debug: DebugData::empty(),
            _phantom: PhantomData,
        }
    }

    // interface implementation

    /// # Safety
    /// `self_` must point to a live `T`.
    pub unsafe fn ref_(self_: *mut T) {
        // SAFETY: caller contract
        let count = unsafe { &*T::get_ref_count(self_) };
        count.assert_valid();
        let old_count = count.raw_count.fetch_add(1, Ordering::SeqCst);
        bun_core::scoped_log!(
            ref_count,
            "0x{:x}   ref {} -> {}",
            self_ as usize,
            old_count,
            old_count + 1,
        );
        debug_assert!(old_count > 0);
    }

    /// # Safety
    /// `self_` must point to a live `T`.
    pub unsafe fn deref(self_: *mut T) {
        // SAFETY: caller contract
        let count = unsafe { &*T::get_ref_count(self_) };
        count.assert_valid();
        let old_count = count.raw_count.fetch_sub(1, Ordering::SeqCst);
        bun_core::scoped_log!(
            ref_count,
            "0x{:x} deref {} -> {}",
            self_ as usize,
            old_count,
            old_count - 1,
        );
        debug_assert!(old_count > 0);
        if old_count == 1 {
            #[cfg(debug_assertions)]
            count.debug.deinit();
            // SAFETY: last ref dropped
            unsafe { T::destructor(self_) };
        }
    }

    // utility functions

    pub fn get(&self) -> u32 {
        self.raw_count.load(Ordering::SeqCst)
    }

    pub fn has_one_ref(&self) -> bool {
        self.assert_valid();
        self.get() == 1
    }

    /// The count is 0 after the destructor is called.
    pub fn assert_no_refs(&self) {
        assert!(self.raw_count.load(Ordering::SeqCst) == 0);
    }

    #[inline]
    pub fn assert_valid(&self) {
        #[cfg(debug_assertions)]
        self.debug.assert_valid();
    }
}

// ──────────────────────────────────────────────────────────────────────────
// SharedRefCount
// ──────────────────────────────────────────────────────────────────────────

/// The count of `#[derive(SharedRefCounted)]`, for what JavaScript threads share. Without them it is
/// not atomic, so like a `Cell` it is not for any other thread.
pub struct SharedRefCount(Cell<u32>);

impl SharedRefCount {
    #[inline]
    pub const fn init() -> Self {
        Self(Cell::new(1))
    }

    #[inline]
    fn if_atomic(&self) -> Option<&AtomicU32> {
        if !bun_core::js_threads::enabled() {
            return None;
        }
        core::hint::cold_path();
        // SAFETY: threads are enabled before any is started, and from then on every access comes by here.
        Some(unsafe { AtomicU32::from_ptr(self.0.as_ptr()) })
    }

    #[inline]
    pub fn has_one_ref(&self) -> bool {
        (self.if_atomic()).map_or_else(|| self.0.get(), |it| it.load(Ordering::Acquire)) == 1
    }

    #[doc(hidden)]
    #[inline]
    pub fn increment(&self) {
        match self.if_atomic() {
            Some(count) => _ = count.fetch_add(1, Ordering::Relaxed),
            None => self.0.update(|it| it + 1),
        }
    }

    /// Whether it was the last ref.
    ///
    /// # Safety
    /// The caller owns one.
    #[doc(hidden)]
    #[inline]
    pub unsafe fn decrement(&self) -> bool {
        match self.if_atomic() {
            Some(count) => count.fetch_sub(1, Ordering::AcqRel) == 1,
            None => self.0.replace(self.0.get() - 1) == 1,
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// CellRefCounted — lightweight intrusive refcount over a raw `Cell<u32>`
// ──────────────────────────────────────────────────────────────────────────

/// Lightweight intrusive refcount trait for types that embed a bare
/// `ref_count: Cell<u32>` field (no [`RefCount<Self>`] wrapper, no debug
/// canary, no thread-lock).
///
/// Implementors supply only [`ref_count`] and [`destroy`]; the trait provides
/// `ref_()`/`deref()` with the canonical inc/dec/destroy-at-zero logic.
///
/// Use `#[derive(CellRefCounted)]` to derive this trait together with the
/// [`AnyRefCounted`] bridge (so [`RefPtr`] accepts the type)
/// and inherent `ref_()`/`deref()` forwarders (so existing call sites that
/// invoke them as inherent methods keep compiling without importing the
/// trait).
///
/// # Safety
/// Single-threaded only (`Cell<u32>` is `!Sync`). The implementor guarantees
/// that every live `*mut Self` reaching `deref` originated from an allocation
/// that `destroy` knows how to free.
///
/// [`ref_count`]: CellRefCounted::ref_count
/// [`destroy`]: CellRefCounted::destroy
pub unsafe trait CellRefCounted: Sized {
    /// Locate the embedded `Cell<u32>` refcount field.
    fn ref_count(&self) -> &Cell<u32>;

    /// Raw-pointer projection to the embedded refcount. Unlike [`ref_count`],
    /// this never materialises a whole-struct `&Self`, so it is sound to call
    /// from contexts where another live borrow (e.g. a `&mut` on a sibling
    /// field) overlaps `*this` under Stacked Borrows. The derive supplies this
    /// via `addr_of!((*this).#field)`.
    ///
    /// # Safety
    /// `this` must point to a live `Self` for the chosen `'a`.
    ///
    /// [`ref_count`]: CellRefCounted::ref_count
    unsafe fn ref_count_raw<'a>(this: *const Self) -> &'a Cell<u32>;

    /// Called exactly once when the refcount reaches zero.
    ///
    /// The default reclaims the allocation as a `Box<Self>` (i.e.
    /// `drop(heap::take(this))`); override only when the allocation came from
    /// somewhere other than `heap::alloc` / `Box::into_raw`, or when extra
    /// teardown must run before field `Drop` impls.
    ///
    /// # Safety
    /// `this` points to a live `Self` whose refcount just hit zero; no other
    /// alias remains. Callee takes ownership and frees the allocation.
    #[inline]
    unsafe fn destroy(this: *mut Self) {
        // SAFETY: caller contract — sole owner of a Box-allocated `Self`.
        drop(unsafe { Box::from_raw(this) });
    }

    /// Increment the intrusive refcount.
    #[inline]
    fn ref_(&self) {
        let rc = self.ref_count();
        rc.set(rc.get() + 1);
    }

    /// Decrement the intrusive refcount; runs [`destroy`](Self::destroy) when
    /// it reaches zero.
    ///
    /// Takes a raw `*mut Self` (not `&self`) so the pointer retains the full
    /// write provenance from `heap::alloc`; routing through `&self` and
    /// casting back to `*mut` would be UB under Stacked Borrows when
    /// `heap::take` reclaims the allocation in `destroy`.
    ///
    /// # Safety
    /// `this` must point to a live `Self` and the caller must own one ref.
    /// After this call `this` may be dangling.
    #[inline]
    unsafe fn deref(this: *mut Self) {
        // SAFETY: caller contract — `this` is live. Project to the `Cell<u32>`
        // only via `ref_count_raw` (no `&Self` formed), so this is sound even
        // when a `&mut` on a sibling field is live in a parent frame.
        let rc = unsafe { Self::ref_count_raw(this) };
        let n = rc.get() - 1;
        rc.set(n);
        if n == 0 {
            // SAFETY: refcount reached zero; no other holders.
            unsafe { Self::destroy(this) };
        }
    }
}

// A blanket `impl<T: ThreadSafeRefCounted> AnyRefCounted for T` would overlap
// with the `RefCounted` blanket above (Rust forbids overlapping blanket impls).
// Instead, thread-safe hosts opt in via `#[derive(ThreadSafeRefCounted)]`,
// which emits the per-type `AnyRefCounted` impl alongside the trait impl.

// ──────────────────────────────────────────────────────────────────────────
// RefPtr
// ──────────────────────────────────────────────────────────────────────────

/// An owned strong reference to an intrusively refcounted `T` (`RefCount`,
/// `ThreadSafeRefCount`, or `CellRefCounted`).
///
/// Holding a `RefPtr` *is* holding one ref: `Drop` releases it (destroying `T`
/// if it was the last), `Clone` takes another. To hand the ref to a raw-pointer
/// consumer (a JS wrapper, a uws userdata slot) use
/// [`into_raw`](Self::into_raw) and reclaim it later with
/// [`from_raw`](Self::from_raw).
#[must_use = "dropping a RefPtr releases its ref"]
#[repr(transparent)]
pub struct RefPtr<T: AnyRefCounted>(NonNull<T>);

impl<T: AnyRefCounted> Drop for RefPtr<T> {
    #[inline]
    fn drop(&mut self) {
        // SAFETY: we own a ref, so the pointee is live; this releases it.
        unsafe { T::rc_deref(self.0.as_ptr()) };
    }
}

// Like `Arc<T>`: sending or sharing a `RefPtr` sends/shares `&T` and may run
// `T`'s destructor on another thread.
// SAFETY: see above; hosts opt in by being `Send + Sync` themselves.
unsafe impl<T: AnyRefCounted + Send + Sync> Send for RefPtr<T> {}
// SAFETY: see above.
unsafe impl<T: AnyRefCounted + Send + Sync> Sync for RefPtr<T> {}

impl<T: AnyRefCounted> RefPtr<T> {
    /// Allocate `value` on the heap and own its initial ref (its embedded count
    /// starts at 1).
    #[inline]
    pub fn new(value: T) -> Self {
        Box::new(value).into()
    }

    /// Take a new ref on `*raw_ptr`.
    ///
    /// # Safety
    /// `raw_ptr` must point to a live `T`.
    #[inline]
    pub unsafe fn init_ref(raw_ptr: *mut T) -> Self {
        // SAFETY: caller contract
        unsafe {
            T::rc_assert_valid(raw_ptr);
            T::rc_ref(raw_ptr);
            Self(NonNull::new_unchecked(raw_ptr))
        }
    }

    /// Take ownership of a ref the caller already holds on `*raw_ptr`, without
    /// incrementing. Inverse of [`into_raw`](Self::into_raw) (`Arc::from_raw`
    /// semantics).
    ///
    /// # Safety
    /// `raw_ptr` must point to a live `T` and the caller must own one ref.
    #[inline]
    pub unsafe fn from_raw(raw_ptr: *mut T) -> Self {
        // SAFETY: caller contract
        unsafe {
            T::rc_assert_valid(raw_ptr);
            Self(NonNull::new_unchecked(raw_ptr))
        }
    }

    /// Give up ownership of the ref without decrementing; whoever holds the
    /// returned pointer now owns it. Inverse of [`from_raw`](Self::from_raw)
    /// (`Arc::into_raw` semantics).
    #[inline]
    pub fn into_raw(self) -> *mut T {
        self.into_non_null().as_ptr()
    }

    /// [`into_raw`](Self::into_raw) as a `NonNull`.
    #[inline]
    pub fn into_non_null(self) -> NonNull<T> {
        core::mem::ManuallyDrop::new(self).0
    }

    /// The pointee's address without affecting the refcount (`Arc::as_ptr`).
    /// It carries the allocation's own provenance, so it may be threaded back
    /// through APIs that eventually free it, provided a ref is held meanwhile.
    ///
    /// This is the only sanctioned way to mutate the pointee: `RefPtr` is a
    /// shared-ownership handle, so a `&mut T` accessor would alias any other
    /// live `RefPtr`/`&T` to the same allocation.
    #[inline]
    pub fn as_ptr(&self) -> *mut T {
        self.0.as_ptr()
    }

    /// [`as_ptr`](Self::as_ptr) as a `NonNull`.
    #[inline]
    pub fn as_non_null(&self) -> NonNull<T> {
        self.0
    }
}

impl<T: AnyRefCounted + ThreadSafeRefCounted> RefPtr<T> {
    /// Returns the last ref, for a `T` that has to be destroyed on another thread.
    pub fn drop_unless_last(self) -> Option<Self> {
        let this = self.into_non_null();
        // SAFETY: live until the ref that `self` held is given up, and afterwards if there was no other.
        let count = unsafe { &*T::get_ref_count(this.as_ptr()) };
        count.assert_valid();
        let old_count = count.raw_count.fetch_sub(1, Ordering::SeqCst);
        bun_core::scoped_log!(
            ref_count,
            "0x{:x} deref {} -> {}",
            this.addr(),
            old_count,
            old_count - 1,
        );
        debug_assert!(old_count > 0);
        if old_count != 1 {
            return None;
        }
        // Relaxed: no other thread has a ref.
        count.raw_count.store(1, Ordering::Relaxed);
        Some(Self(this))
    }
}

/// As [`RefPtr::new`], for a value that is on the heap already.
impl<T: AnyRefCounted> From<Box<T>> for RefPtr<T> {
    #[inline]
    fn from(value: Box<T>) -> Self {
        crate::AliasableBox::from(value).into()
    }
}

/// Pointers into the value stay valid.
impl<T: AnyRefCounted> From<crate::AliasableBox<T>> for RefPtr<T> {
    #[inline]
    fn from(value: crate::AliasableBox<T>) -> Self {
        let ptr = value.into_non_null();
        // SAFETY: it was owned up to here, so it is live.
        debug_assert!(unsafe { T::rc_has_one_ref(ptr.as_ptr()) });
        Self(ptr)
    }
}

impl<T: AnyRefCounted> Clone for RefPtr<T> {
    /// Takes another ref on the same allocation.
    #[inline]
    fn clone(&self) -> Self {
        // SAFETY: we own a ref, so the pointee is live.
        unsafe { Self::init_ref(self.0.as_ptr()) }
    }
}

impl<T: AnyRefCounted> core::ops::Deref for RefPtr<T> {
    type Target = T;
    #[inline]
    fn deref(&self) -> &T {
        // SAFETY: we own a ref, so the pointee is live for the borrow.
        // Single-threaded hosts are !Send/!Sync so no concurrent mutation;
        // thread-safe hosts coordinate their own interior mutability.
        unsafe { self.0.as_ref() }
    }
}

/// Points at something that it can outlive.
pub trait Detach: AnyRefCounted {
    fn detach(&self);
}

/// The ref held by what `T` points at. Dropping it detaches `T`.
pub struct Attached<T: Detach>(RefPtr<T>);

impl<T: Detach> From<RefPtr<T>> for Attached<T> {
    #[inline]
    fn from(value: RefPtr<T>) -> Self {
        Self(value)
    }
}

impl<T: Detach> Drop for Attached<T> {
    #[inline]
    fn drop(&mut self) {
        T::detach(&self.0);
    }
}

impl<T: Detach> core::ops::Deref for Attached<T> {
    type Target = RefPtr<T>;
    #[inline]
    fn deref(&self) -> &RefPtr<T> {
        &self.0
    }
}

// ──────────────────────────────────────────────────────────────────────────
// DebugData
// ──────────────────────────────────────────────────────────────────────────

#[cfg(debug_assertions)]
const MAGIC_VALID: u32 = 0x2f84_e51d;

/// Debug-only liveness canary embedded in `RefCount`/`ThreadSafeRefCount`:
/// poisoned when the destructor runs, so a ref/deref through a dangling
/// pointer asserts instead of silently corrupting the count.
#[cfg(debug_assertions)]
struct DebugData {
    magic: AtomicU32,
}

#[cfg(debug_assertions)]
impl DebugData {
    const fn empty() -> Self {
        Self {
            magic: AtomicU32::new(MAGIC_VALID),
        }
    }

    fn assert_valid(&self) {
        debug_assert!(
            self.magic.load(Ordering::Relaxed) == MAGIC_VALID,
            "ref/deref on a destroyed refcount"
        );
    }

    fn deinit(&self) {
        self.assert_valid();
        self.magic.store(0, Ordering::Relaxed);
    }
}

// ──────────────────────────────────────────────────────────────────────────
// helpers
// ──────────────────────────────────────────────────────────────────────────

bun_core::declare_scope!(ref_count, hidden);

// ──────────────────────────────────────────────────────────────────────────
// Tests
//
// Run under Miri (`bun run rust:miri -p bun_ptr`): every path here walks raw
// pointers through `Box::into_raw` / `heap::take`, so Tree Borrows is what
// proves the ref/deref/destructor handoff does not alias or use-after-free.
// ──────────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use core::sync::atomic::AtomicUsize;
    use std::sync::{Mutex, MutexGuard, PoisonError};

    static DROPS: AtomicUsize = AtomicUsize::new(0);

    /// `DROPS` is process-wide but libtest runs `#[test]`s on parallel threads,
    /// so every test asserting on it holds this for its duration.
    static SERIAL: Mutex<()> = Mutex::new(());

    fn serial() -> MutexGuard<'static, ()> {
        SERIAL.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn drops() -> usize {
        DROPS.load(Ordering::SeqCst)
    }

    // ── RefCount (single-threaded) ────────────────────────────────────────

    struct Thing {
        ref_count: RefCount<Thing>,
        payload: Box<u32>,
    }

    impl Thing {
        fn new(payload: u32) -> *mut Thing {
            bun_core::heap::into_raw(Box::new(Thing {
                ref_count: RefCount::init(),
                payload: Box::new(payload),
            }))
        }
    }

    impl Drop for Thing {
        fn drop(&mut self) {
            DROPS.fetch_add(1, Ordering::SeqCst);
        }
    }

    impl RefCounted for Thing {
        unsafe fn get_ref_count(this: *mut Self) -> *mut RefCount<Self> {
            // SAFETY: caller contract — `this` is in-bounds of a `Thing`
            // allocation. Pure field projection, no read.
            unsafe { &raw mut (*this).ref_count }
        }
        unsafe fn destructor(this: *mut Self) {
            // SAFETY: caller contract — refcount hit zero, sole owner.
            drop(unsafe { bun_core::heap::take(this) });
        }
    }

    #[test]
    fn ref_count_ref_deref_destroys_at_zero() {
        let _serial = serial();
        let before = drops();
        let t = Thing::new(7);
        // SAFETY: `t` is live with one ref.
        unsafe {
            RefCount::<Thing>::ref_(t);
            assert_eq!((*RefCounted::get_ref_count(t)).get(), 2);
            RefCount::<Thing>::deref(t);
            assert!((*RefCounted::get_ref_count(t)).has_one_ref());
            assert_eq!(*(*t).payload, 7);
            // Last ref: runs `destructor`, freeing the allocation.
            RefCount::<Thing>::deref(t);
        }
        assert_eq!(drops(), before + 1);
    }

    #[test]
    fn ref_ptr_round_trip() {
        let _serial = serial();
        let before = drops();
        let p = RefPtr::new(Thing {
            ref_count: RefCount::init(),
            payload: Box::new(42),
        });
        assert_eq!(*p.payload, 42);

        let q = p.clone();
        let r = p.clone();
        assert_eq!(p.as_ptr(), q.as_ptr());
        assert_eq!(p.as_ptr(), r.as_ptr());
        drop(r);
        drop(q);
        assert_eq!(drops(), before);

        // `into_raw` hands the ref off without decrementing; `from_raw` takes it back.
        let raw = p.into_raw();
        // SAFETY: `raw` still owns the ref `p` gave up.
        let p = unsafe { RefPtr::from_raw(raw) };
        assert_eq!(*p.payload, 42);
        drop(p);
        assert_eq!(drops(), before + 1);
    }

    #[test]
    fn ref_ptr_init_ref_releases_on_drop() {
        let _serial = serial();
        let before = drops();
        let t = Thing::new(3);
        {
            // SAFETY: `t` is live; the guard's ref keeps it alive for the scope.
            let _guard = unsafe { RefPtr::init_ref(t) };
            // SAFETY: two refs outstanding.
            assert_eq!(unsafe { (*RefCounted::get_ref_count(t)).get() }, 2);
        }
        // SAFETY: the original ref is still outstanding.
        assert!(unsafe { (*RefCounted::get_ref_count(t)).has_one_ref() });
        // SAFETY: releasing the last ref.
        unsafe { RefCount::<Thing>::deref(t) };
        assert_eq!(drops(), before + 1);
    }

    #[test]
    fn ref_ptr_cloned_from_a_cell_outlives_the_cell() {
        use crate::RefPtrCellExt as _;
        let _serial = serial();
        let before = drops();
        // SAFETY: `Thing::new` gives up its one ref.
        let cell = Cell::new(Some(unsafe { RefPtr::from_raw(Thing::new(5)) }));
        let thing = cell.cloned().unwrap();
        cell.set(None);
        assert!(cell.cloned().is_none());
        assert_eq!((*thing.payload, drops()), (5, before));
        drop(thing);
        assert_eq!(drops(), before + 1);
    }

    #[test]
    fn ref_ptr_from_raw_consumes_caller_ref() {
        let _serial = serial();
        let before = drops();
        let t = Thing::new(3);
        // SAFETY: `t` is live and we own the one ref the RefPtr will consume.
        drop(unsafe { RefPtr::from_raw(t) });
        assert_eq!(drops(), before + 1);
    }

    // ── ThreadSafeRefCount (atomic, cross-thread) ─────────────────────────

    #[derive(crate::ThreadSafeRefCounted)]
    struct Shared {
        ref_count: ThreadSafeRefCount<Shared>,
        payload: Box<u32>,
    }

    impl Drop for Shared {
        fn drop(&mut self) {
            DROPS.fetch_add(1, Ordering::SeqCst);
        }
    }

    /// `*mut Shared` is not `Send`; the refcount is what makes sharing it sound.
    #[derive(Clone, Copy)]
    struct SendPtr(*mut Shared);
    // SAFETY: `Shared`'s payload is only read across threads, and every thread
    // holds its own ref for the duration (taken before spawn).
    unsafe impl Send for SendPtr {}

    #[test]
    fn thread_safe_ref_count_cross_thread_destroy() {
        let _serial = serial();
        let before = drops();
        let s = bun_core::heap::into_raw(Box::new(Shared {
            ref_count: ThreadSafeRefCount::init(),
            payload: Box::new(5),
        }));

        const N: usize = 4;
        let mut handles = Vec::with_capacity(N);
        for _ in 0..N {
            // SAFETY: `s` is live and we hold a ref while handing one out.
            unsafe { ThreadSafeRefCount::<Shared>::ref_(s) };
            let p = SendPtr(s);
            handles.push(std::thread::spawn(move || {
                let p = p;
                // SAFETY: this thread owns one ref, so `*p.0` is live.
                unsafe {
                    assert_eq!(*(*p.0).payload, 5);
                    ThreadSafeRefCount::<Shared>::deref(p.0);
                }
            }));
        }
        for h in handles {
            h.join().unwrap();
        }
        assert_eq!(drops(), before);
        // SAFETY: the initial ref; last one out runs `destructor`.
        unsafe { ThreadSafeRefCount::<Shared>::deref(s) };
        assert_eq!(drops(), before + 1);
    }

    #[test]
    fn drop_unless_last_defers_destruction() {
        let _serial = serial();
        let before = drops();
        let first = RefPtr::new(Shared {
            ref_count: ThreadSafeRefCount::init(),
            payload: Box::new(8),
        });
        assert!(first.clone().drop_unless_last().is_none());
        let last = first.drop_unless_last().unwrap();
        assert_eq!(*last.payload, 8);
        assert_eq!(drops(), before);
        drop(last);
        assert_eq!(drops(), before + 1);
    }

    // ── CellRefCounted ────────────────────────────────────────────────────

    struct Light {
        ref_count: Cell<u32>,
        payload: Box<u32>,
    }

    impl Drop for Light {
        fn drop(&mut self) {
            DROPS.fetch_add(1, Ordering::SeqCst);
        }
    }

    // SAFETY: every `*mut Light` reaching `deref` came from `Box::into_raw`,
    // which the default `destroy` reclaims.
    unsafe impl CellRefCounted for Light {
        fn ref_count(&self) -> &Cell<u32> {
            &self.ref_count
        }
        unsafe fn ref_count_raw<'a>(this: *const Self) -> &'a Cell<u32> {
            // SAFETY: caller contract — `this` is live. Field projection only;
            // no whole-struct `&Self` is formed.
            unsafe { &*(&raw const (*this).ref_count) }
        }
    }

    #[test]
    fn cell_ref_counted_destroys_at_zero() {
        let _serial = serial();
        let before = drops();
        let l = bun_core::heap::into_raw(Box::new(Light {
            ref_count: Cell::new(1),
            payload: Box::new(11),
        }));
        // SAFETY: `l` is live.
        unsafe {
            (*l).ref_();
            assert_eq!((*l).ref_count.get(), 2);
            CellRefCounted::deref(l);
            assert_eq!(*(*l).payload, 11);
            assert_eq!(drops(), before);
            CellRefCounted::deref(l);
        }
        assert_eq!(drops(), before + 1);
    }

    // ── helpers ───────────────────────────────────────────────────────────

    #[test]
    fn type_base_name_strips_module_path() {
        assert_eq!(type_base_name("a::b::Foo"), "Foo");
        assert_eq!(type_base_name("a::b::Foo<c::Bar>"), "Foo<c::Bar>");
        assert_eq!(type_base_name("Foo"), "Foo");
    }
}
