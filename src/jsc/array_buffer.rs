use core::ffi::c_void;
use core::ptr::{self, NonNull};

use bun_core::ExternalShared;

use crate::strong::StrongClearedDuringShutdown;
use crate::{ComptimeStringMapExt as _, JSGlobalObject, JSType, JSValue, JsError, JsResult};

/// `void (*)(void* bytes, void* deallocatorContext)` called on any thread
/// when a zero-copy ArrayBuffer/typed array backing store is collected.
pub type JSTypedArrayBytesDeallocator = Option<unsafe extern "C" fn(*mut c_void, *mut c_void)>;

// ──────────────────────────────────────────────────────────────────────────
// ArrayBuffer
// ──────────────────────────────────────────────────────────────────────────

// Clone/Copy: bitwise OK — `ptr` borrows the backing store of the JS
// ArrayBuffer kept alive by `value`; this struct is a non-owning view.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct ArrayBuffer {
    pub ptr: *mut u8,
    pub len: usize,
    pub byte_len: usize,
    pub value: JSValue,
    pub typed_array_type: JSType,
    pub shared: bool,
    /// True for resizable ArrayBuffer or growable SharedArrayBuffer — borrowing
    /// a slice from one is unsafe (it can shrink/reallocate underneath you).
    pub resizable: bool,
}

impl Default for ArrayBuffer {
    fn default() -> Self {
        Self {
            ptr: ptr::null_mut(),
            len: 0,
            byte_len: 0,
            value: JSValue::ZERO,
            typed_array_type: JSType::Cell,
            shared: false,
            resizable: false,
        }
    }
}

// Aliasing: `JSGlobalObject` is an opaque ZST handle on the Rust side — the
// `&JSGlobalObject` reference covers zero bytes, and all mutation happens inside
// C++ on memory Rust never observes. Declaring the FFI parameter as
// `*const JSGlobalObject` (ABI-identical) lets `&JSGlobalObject` coerce directly
// without a `&T as *const T as *mut T` provenance laundering cast. This matches
// the pattern used by `JSGlobalObject`'s own extern block in `JSGlobalObject.rs`.
unsafe extern "C" {
    // safe: `JSGlobalObject` is an opaque `UnsafeCell`-backed ZST handle (`&` is
    // ABI-identical to non-null `*const`); remaining args are by-value scalars.
    safe fn ArrayBuffer__fromSharedMemfd(
        fd: i64,
        global: &JSGlobalObject,
        byte_offset: usize,
        byte_length: usize,
        total_size: usize,
        ty: JSType,
    ) -> JSValue;
    // safe: `JSGlobalObject` is an opaque `UnsafeCell`-backed ZST handle;
    // `&mut *mut u8` is ABI-identical to a non-null `void**` out-param the
    // callee fills on success.
    pub(crate) safe fn Bun__allocUint8ArrayForCopy(
        global: &JSGlobalObject,
        len: usize,
        out: &mut *mut u8,
    ) -> JSValue;
    safe fn Bun__allocArrayBufferForCopy(
        global: &JSGlobalObject,
        len: usize,
        out: &mut *mut u8,
    ) -> JSValue;
    fn JSArrayBuffer__fromDefaultAllocator(
        global: *const JSGlobalObject,
        ptr: *mut u8,
        len: usize,
    ) -> JSValue;
    // NOT `safe`: C++ adopts `ptr..ptr+len` as the backing store of a
    // JS-visible ArrayBuffer (every JS read/write dereferences it) and calls
    // `dealloc(ptr, ctx)` on GC, so these are unsafe to call with arbitrary
    // values. The validity obligation is the documented `# Safety` contract
    // of the `unsafe` public wrappers (`make_*_with_bytes_no_copy`) below.
    fn Bun__makeArrayBufferWithBytesNoCopy(
        global: &JSGlobalObject,
        ptr: *mut c_void,
        len: usize,
        dealloc: JSTypedArrayBytesDeallocator,
        ctx: *mut c_void,
    ) -> JSValue;
    fn Bun__makeTypedArrayWithBytesNoCopy(
        global: &JSGlobalObject,
        ty: TypedArrayType,
        ptr: *mut c_void,
        len: usize,
        dealloc: JSTypedArrayBytesDeallocator,
        ctx: *mut c_void,
    ) -> JSValue;
    fn Bun__createTypedArrayForCopy(
        global: *const JSGlobalObject,
        ty: TypedArrayType,
        ptr: *const c_void,
        len: usize,
    ) -> JSValue;
    safe fn JSC__ArrayBuffer__createUndetachable(
        global: &JSGlobalObject,
        len: usize,
    ) -> Option<ExternalShared<JSCArrayBuffer>>;
    safe fn JSC__ArrayBuffer__toJS(self_: &JSCArrayBuffer, global: &JSGlobalObject) -> JSValue;
    fn JSC__ArrayBuffer__asBunArrayBuffer(self_: &JSCArrayBuffer, out: *mut ArrayBuffer);
    // safe: `JSCArrayBuffer` is an `opaque_handle!` ZST handle (`!Freeze` via
    // `UnsafeCell`); `&` is ABI-identical to a non-null `*mut` and the C++
    // `RefCounted<ArrayBuffer>` count mutation is interior to the opaque cell.
    safe fn JSC__ArrayBuffer__ref(self_: &JSCArrayBuffer);
    fn JSC__ArrayBuffer__deref(self_: *mut JSCArrayBuffer);
    // safe: by-value `JSValue`; `None` for non-buffer values.
    safe fn JSC__JSValue__pinAndRefArrayBuffer(
        v: JSValue,
        global: &JSGlobalObject,
        out_ptr: &mut *mut u8,
        out_byte_len: &mut usize,
        out_can_be_freed_while_pinned: &mut bool,
    ) -> Option<ArrayBufferPinGuard>;
    fn JSC__ArrayBuffer__unpinAndDeref(self_: NonNull<JSCArrayBuffer>);
    fn Bun__JSArray__collectBufferSpans(
        global: &JSGlobalObject,
        value: JSValue,
        pin_buffers: bool,
        out_cell_to_root: &mut JSValue,
        ctx: *mut c_void,
        append: unsafe extern "C" fn(
            ctx: *mut c_void,
            element: JSValue,
            data: *mut u8,
            byte_len: usize,
            is_wasm_memory: bool,
            remaining_count: usize,
            guard: Option<ArrayBufferPinGuard>,
        ) -> bool,
    ) -> i32;
    // safe: by-value `JSValue`; false for non-buffer values.
    safe fn JSC__JSValue__isNonSharedWasmMemory(v: JSValue) -> bool;
    safe fn JSC__JSValue__canBeFreedWhilePinned(v: JSValue) -> bool;
    // safe: by-value `JSValue`; empty for non-buffer values.
    safe fn JSC__JSValue__findWasmMemory(v: JSValue, out_offset: &mut usize) -> JSValue;
    // safe: by-value `JSValue`; the callee always fills both out-params.
    safe fn JSC__JSValue__arrayBufferExtent(v: JSValue, out_ptr: &mut *mut u8, out_len: &mut usize);
}

impl ArrayBuffer {
    pub fn is_detached(&self) -> bool {
        self.ptr.is_null()
    }

    /// Limits the view to at most `len` bytes at `offset`.
    #[inline]
    pub fn narrow(&mut self, offset: usize, len: usize) {
        let offset = offset.min(self.byte_len);
        self.ptr = self.ptr.wrapping_add(offset);
        self.byte_len = len.min(self.byte_len - offset);
        self.len = self.byte_len;
    }

    /// Returns true if another thread can write to the bytes (`SharedArrayBuffer`) or JS that runs
    /// during the call can unmap them with `resize()`.
    pub fn can_change_under_borrow(&self) -> bool {
        self.shared || self.resizable
    }

    /// Returns a private copy of the bytes, or `None` if allocation fails. Never inlined, so the
    /// compiler can't re-read the `SharedArrayBuffer` in place of the copy.
    #[inline(never)]
    pub fn try_copy_bytes(&self) -> Option<Vec<u8>> {
        let bytes = self.byte_slice();
        let mut copy = Vec::new();
        copy.try_reserve_exact(bytes.len()).ok()?;
        copy.extend_from_slice(bytes);
        Some(copy)
    }

    /// True if a pin doesn't keep these bytes mapped. `resize()` unmaps the pages it trims, and
    /// `grow()` detaches a non-shared `WebAssembly.Memory`'s buffer regardless of the pin count,
    /// which frees the old block immediately or when the memory is collected.
    /// Copy these bytes if the borrow outlives the call.
    ///
    /// A call instead of a field, so that `as_array_buffer` callers that never ask don't pay for the answer.
    pub fn can_be_freed_while_pinned(&self) -> bool {
        JSC__JSValue__canBeFreedWhilePinned(self.value)
    }

    /// Returns the live non-shared `WebAssembly.Memory` under `view` and where the view starts in it.
    /// `grow()` detaches the view but keeps that offset valid.
    pub fn find_wasm_memory(view: JSValue) -> Option<(JSValue, usize)> {
        let mut view_offset = 0;
        let memory = JSC__JSValue__findWasmMemory(view, &mut view_offset);
        (!memory.is_empty()).then_some((memory, view_offset))
    }

    /// Copies as much of `bytes` as fits at `offset` in the current range of `target`, which is a
    /// buffer, a view or a `WebAssembly.Memory`. Returns how much it copied. `None` means that
    /// `target` is detached or out of bounds, or ends at or before `offset`.
    pub fn write_to_live(target: JSValue, offset: usize, bytes: &[u8]) -> Option<usize> {
        let mut live = ArrayBuffer::default();
        JSC__JSValue__arrayBufferExtent(target, &mut live.ptr, &mut live.byte_len);
        let target = live.byte_slice_mut().get_mut(offset..)?;
        let n = bytes.len().min(target.len());
        target[..n].copy_from_slice(&bytes[..n]);
        (!target.is_empty()).then_some(n)
    }

    // require('buffer').kMaxLength.
    // keep in sync with Bun::Buffer::kMaxLength
    pub const MAX_SIZE: usize = 1 << 32;

    pub fn bytes_per_element(&self) -> Option<u8> {
        match self.typed_array_type {
            JSType::ArrayBuffer | JSType::DataView => None,
            JSType::Uint8Array | JSType::Uint8ClampedArray | JSType::Int8Array => Some(1),
            JSType::Uint16Array | JSType::Int16Array | JSType::Float16Array => Some(2),
            JSType::Uint32Array | JSType::Int32Array | JSType::Float32Array => Some(4),
            JSType::BigUint64Array | JSType::BigInt64Array | JSType::Float64Array => Some(8),
            _ => None,
        }
    }
}

impl ArrayBuffer {
    /// `Ok(JSValue::ZERO)` means the C++ side declined (length above the
    /// ArrayBuffer limit, `mmap` failed, or Windows) and the caller falls back
    /// to copying; the typed-array allocation can also throw, so empty alone
    /// does not mean "declined".
    #[inline]
    pub fn to_array_buffer_from_shared_memfd(
        fd: i64,
        global: &JSGlobalObject,
        byte_offset: usize,
        byte_length: usize,
        total_size: usize,
        ty: JSType,
    ) -> JsResult<JSValue> {
        crate::call_check_slow(global, || {
            ArrayBuffer__fromSharedMemfd(fd, global, byte_offset, byte_length, total_size, ty)
        })
    }

    pub fn create<const KIND: JSType>(global: &JSGlobalObject, bytes: &[u8]) -> JsResult<JSValue> {
        crate::mark_binding!();
        const { assert!(matches!(KIND, JSType::Uint8Array | JSType::ArrayBuffer)) };
        if KIND == JSType::Uint8Array {
            crate::cpp::Bun__createUint8ArrayForCopy(global, bytes, false)
        } else {
            crate::cpp::Bun__createArrayBufferForCopy(global, bytes)
        }
    }

    pub fn create_buffer(global: &JSGlobalObject, bytes: &[u8]) -> JsResult<JSValue> {
        crate::mark_binding!();
        crate::cpp::Bun__createUint8ArrayForCopy(global, bytes, true)
    }

    pub fn create_uint8_array(global: &JSGlobalObject, bytes: &[u8]) -> JsResult<JSValue> {
        crate::mark_binding!();
        crate::cpp::Bun__createUint8ArrayForCopy(global, bytes, false)
    }

    pub fn alloc<'a, const KIND: JSType>(
        global: &JSGlobalObject,
        len: u32,
    ) -> JsResult<(JSValue, &'a mut [u8])> {
        const { assert!(matches!(KIND, JSType::Uint8Array | JSType::ArrayBuffer)) };
        let mut ptr_out: *mut u8 = ptr::null_mut();
        let buf = crate::host_fn::from_js_host_call(global, || {
            if KIND == JSType::Uint8Array {
                Bun__allocUint8ArrayForCopy(global, len as usize, &mut ptr_out)
            } else {
                Bun__allocArrayBufferForCopy(global, len as usize, &mut ptr_out)
            }
        })?;
        // SAFETY: Bun__alloc*ForCopy writes a valid `len`-byte buffer pointer into ptr_out on success.
        let slice = unsafe { bun_core::ffi::slice_mut(ptr_out, len as usize) };
        Ok((buf, slice))
    }

    pub fn from_typed_array(ctx: &JSGlobalObject, value: JSValue) -> ArrayBuffer {
        value.as_array_buffer(ctx).unwrap()
    }

    /// Ownership of `bytes` transfers to JSC either way: above
    /// `MAX_ARRAY_BUFFER_SIZE` the C++ side frees them and throws a RangeError.
    pub fn from_default_allocator(
        global: &JSGlobalObject,
        typed_array_type: JSType,
        bytes: Vec<u8>,
    ) -> JsResult<JSValue> {
        let adopt = match typed_array_type {
            JSType::ArrayBuffer => JSArrayBuffer__fromDefaultAllocator,
            JSType::Uint8Array => crate::js_uint8_array::JSUint8Array__fromDefaultAllocator,
            _ => unreachable!("Not implemented yet"),
        };
        // C++ does not take a buffer with nothing in it.
        let bytes = if bytes.is_empty() {
            &mut []
        } else {
            bytes.leak()
        };
        // SAFETY: a buffer of the default allocator, whose ownership transfers to JSC.
        crate::call_zero_is_throw(global, || unsafe {
            adopt(global, bytes.as_mut_ptr(), bytes.len())
        })
    }

    /// Any length is accepted here; the C++ side that adopts the bytes throws a
    /// RangeError above JSC's `MAX_ARRAY_BUFFER_SIZE`.
    pub fn from_bytes(bytes: &mut [u8], typed_array_type: JSType) -> ArrayBuffer {
        ArrayBuffer {
            len: bytes.len(),
            byte_len: bytes.len(),
            typed_array_type,
            ptr: bytes.as_mut_ptr(),
            ..Default::default()
        }
    }

    /// Hand this descriptor's bytes to JSC with a caller-supplied finalizer:
    /// `callback(self.ptr, deallocator)` runs exactly once on any thread,
    /// when the returned object is collected or before this returns `Err`
    /// (never, if `callback` is `None`).
    ///
    /// # Safety
    ///
    /// `self.ptr` must be the live backing allocation of `self.byte_len`
    /// bytes and stay valid (including for writes) for the returned object's
    /// entire lifetime: until `callback` runs, or indefinitely when
    /// `callback` is `None`. `callback`, if `Some`, must be sound to invoke
    /// once with `(self.ptr, deallocator)`, and `deallocator` must remain
    /// valid until then.
    pub unsafe fn to_js_with_context(
        self,
        ctx: &JSGlobalObject,
        deallocator: *mut c_void,
        callback: JSTypedArrayBytesDeallocator,
    ) -> JsResult<JSValue> {
        if !self.value.is_empty() {
            return Ok(self.value);
        }

        if self.typed_array_type == JSType::ArrayBuffer {
            // SAFETY: forwarded verbatim; the caller upholds this method's
            // contract, which matches the callee's.
            return unsafe {
                make_array_buffer_with_bytes_no_copy(
                    ctx,
                    self.ptr.cast(),
                    self.byte_len,
                    callback,
                    deallocator,
                )
            };
        }

        // SAFETY: same as the ArrayBuffer arm above.
        unsafe {
            make_typed_array_with_bytes_no_copy(
                ctx,
                self.typed_array_type.to_typed_array_type(),
                self.ptr.cast(),
                self.byte_len,
                callback,
                deallocator,
            )
        }
    }

    /// The equivalent of
    ///
    /// ```js
    ///    new ArrayBuffer(view.buffer, view.byteOffset, view.byteLength)
    /// ```
    // An aliased `&self -> &mut [_]` accessor is forbidden in Rust. Split into a shared
    // accessor (`&self -> &[u8]`) and an exclusive one (`&mut self -> &mut [u8]`).
    #[inline]
    pub fn byte_slice(&self) -> &[u8] {
        if self.is_detached() {
            return &[];
        }
        // SAFETY: ptr is non-null (checked above) and backed by JSC ArrayBuffer of byte_len bytes.
        // Hot path — bare `from_raw_parts` to avoid the helper's redundant null-branch.
        unsafe { core::slice::from_raw_parts(self.ptr, self.byte_len) }
    }

    #[inline]
    pub fn byte_slice_mut(&mut self) -> &mut [u8] {
        if self.is_detached() {
            return &mut [];
        }
        // SAFETY: ptr is non-null (checked above) and backed by JSC ArrayBuffer of byte_len bytes.
        // `&mut self` enforces exclusive access to this view.
        unsafe { core::slice::from_raw_parts_mut(self.ptr, self.byte_len) }
    }

    /// The equivalent of
    ///
    /// ```js
    ///    new ArrayBuffer(view.buffer, view.byteOffset, view.byteLength)
    /// ```
    #[inline]
    pub fn slice(&self) -> &[u8] {
        self.byte_slice()
    }

    #[inline]
    pub fn slice_mut(&mut self) -> &mut [u8] {
        self.byte_slice_mut()
    }

    /// The whole `u32`s of the view. `Unaligned`: JS can put an ArrayBuffer over any address.
    #[inline]
    pub fn as_u32(&mut self) -> &mut [bun_core::Unaligned<u32>] {
        bun_core::Unaligned::slice_of_mut(self.byte_slice_mut())
    }
}

// ──────────────────────────────────────────────────────────────────────────
// PinnedArrayBuffer
// ──────────────────────────────────────────────────────────────────────────

/// A byte range of a pinned JS buffer, or a native copy of it. `pin_*` takes no GC root, `root_*` pins and roots.
pub struct PinnedArrayBuffer<const WRITABLE: bool = false> {
    /// Constructed and dropped on the JS thread.
    _guard: ArrayBufferPinGuard,
    /// Delays finalizers registered on the view (`FinalizationRegistry`, Node-API) until this drops.
    _root: Option<StrongClearedDuringShutdown>,
    storage: Storage,
}

pub type PinnedArrayBufferMut = PinnedArrayBuffer<true>;

enum Storage {
    /// A range of the backing store.
    BackingStore(NonNull<[u8]>),
    /// Boxed because it is rare and this struct is moved by value on hot paths.
    NativeCopy(Box<NativeCopy>),
}

impl Storage {
    const EMPTY: Self = Self::BackingStore(NonNull::slice_from_raw_parts(NonNull::dangling(), 0));
}

/// Native bytes that replace the backing store.
struct NativeCopy {
    bytes: Vec<u8>,
    /// The `WebAssembly.Memory` and the offset in it where [`write_back`](PinnedArrayBuffer::write_back) copies `bytes`.
    /// `grow()` detaches the view but keeps the offset valid. `None` for a read-only snapshot.
    write_back_to: Option<(StrongClearedDuringShutdown, usize)>,
}

impl NativeCopy {
    /// Copies the first `len` bytes to `write_back_to`.
    fn write_back(&self, len: usize) {
        let Some((memory, offset)) = &self.write_back_to else {
            return;
        };
        let n = len.min(self.bytes.len());
        ArrayBuffer::write_to_live(memory.get(), *offset, &self.bytes[..n]);
    }
}

impl PinnedArrayBuffer {
    /// For a `value` that the stack or a wrapper's slot keeps alive. Copies bytes that can be freed while pinned.
    /// `None` if `value` is not an ArrayBuffer/view or its buffer could not be
    /// materialized or copied. A detached view yields an empty range.
    pub fn pin_read_only(global: &JSGlobalObject, value: JSValue) -> Option<Self> {
        let (mut this, can_be_freed_while_pinned) = Self::new(global, value, 0, usize::MAX)?;
        (!can_be_freed_while_pinned || this.copy_bytes(|_| {})).then_some(this)
    }

    /// [`pin_read_only`](Self::pin_read_only) plus a GC root, for a job. Reports a copy to the GC.
    pub fn root_read_only(global: &JSGlobalObject, value: JSValue) -> Option<Self> {
        Self::root_read_only_range(global, value, 0, usize::MAX)
    }

    /// [`root_read_only`](Self::root_read_only) for at most `len` bytes at `offset` in `value`.
    pub fn root_read_only_range(
        global: &JSGlobalObject,
        value: JSValue,
        offset: usize,
        len: usize,
    ) -> Option<Self> {
        let (mut this, can_be_freed_while_pinned) = Self::new(global, value, offset, len)?;
        this._root = Some(StrongClearedDuringShutdown::create(value, global));
        (!can_be_freed_while_pinned || this.snapshot(global)).then_some(this)
    }

    /// Copies the bytes, and later reads use the copy. Returns `false` if the copy can't be allocated.
    pub fn snapshot(&mut self, global: &JSGlobalObject) -> bool {
        self.copy_bytes(|len| global.vm().report_extra_memory(len))
    }
}

impl<const WRITABLE: bool> PinnedArrayBuffer<WRITABLE> {
    /// Also returns whether the bytes [`can_be_freed_while_pinned`](ArrayBuffer::can_be_freed_while_pinned).
    fn new(
        global: &JSGlobalObject,
        value: JSValue,
        offset: usize,
        len: usize,
    ) -> Option<(Self, bool)> {
        let (guard, mut view, can_be_freed_while_pinned) = ArrayBufferPinGuard::pin(global, value)?;
        view.narrow(offset, len);
        let bytes = NonNull::new(ptr::slice_from_raw_parts_mut(view.ptr, view.byte_len));
        let this = Self {
            _guard: guard,
            _root: None,
            storage: bytes.map_or(Storage::EMPTY, Storage::BackingStore),
        };
        Some((this, can_be_freed_while_pinned))
    }

    /// Pins a range. `None` also if the bytes can be freed while pinned.
    pub fn pin_without_copy(
        global: &JSGlobalObject,
        value: JSValue,
        offset: usize,
        len: usize,
    ) -> Option<Self> {
        let (this, can_be_freed_while_pinned) = Self::new(global, value, offset, len)?;
        (!can_be_freed_while_pinned).then_some(this)
    }

    /// Pins and roots a range. If `WRITABLE`, call [`write_back`](PinnedArrayBufferMut::write_back) after the job.
    ///
    /// SAFETY: only system calls access the bytes, because those of a resizable buffer are not copied.
    pub unsafe fn root_for_syscall(
        global: &JSGlobalObject,
        value: JSValue,
        offset: usize,
        len: usize,
    ) -> Option<Self> {
        let (mut this, can_be_freed_while_pinned) = Self::new(global, value, offset, len)?;
        this._root = Some(StrongClearedDuringShutdown::create(value, global));
        if !can_be_freed_while_pinned
            || this.slice().is_empty()
            || !JSC__JSValue__isNonSharedWasmMemory(value)
        {
            return Some(this);
        }
        if !WRITABLE {
            let is_copied = this.copy_bytes(|len| global.vm().report_extra_memory(len));
            return is_copied.then_some(this);
        }
        // Nothing can detach the view of a collected memory.
        let (target, view_offset) = ArrayBuffer::find_wasm_memory(value).unwrap_or((value, 0));
        this.storage = Storage::NativeCopy(Box::new(NativeCopy {
            bytes: vec![0u8; this.slice().len()],
            write_back_to: Some((
                StrongClearedDuringShutdown::create(target, global),
                view_offset + offset,
            )),
        }));
        Some(this)
    }

    fn copy_bytes(&mut self, report: impl FnOnce(usize)) -> bool {
        let bytes = self.slice();
        if bytes.is_empty() || self.is_copy() {
            return true;
        }
        let mut copy = Vec::new();
        if copy.try_reserve_exact(bytes.len()).is_err() {
            return false;
        }
        copy.extend_from_slice(bytes);
        report(copy.len());
        self.storage = Storage::NativeCopy(Box::new(NativeCopy {
            bytes: copy,
            write_back_to: None,
        }));
        true
    }

    pub(crate) fn is_copy(&self) -> bool {
        matches!(self.storage, Storage::NativeCopy(_))
    }

    #[inline]
    pub fn slice(&self) -> &[u8] {
        match &self.storage {
            // SAFETY: the range is empty, or the guard pins and owns a reference to its buffer. Bytes that can be freed
            // while pinned are accessed only by constructors and by the system calls of `root_for_syscall`'s callers.
            Storage::BackingStore(bytes) => unsafe { bytes.as_ref() },
            Storage::NativeCopy(copy) => &copy.bytes,
        }
    }

    #[inline]
    pub fn as_mut_ptr(&mut self) -> *mut [u8] {
        match &mut self.storage {
            Storage::BackingStore(bytes) => bytes.as_ptr(),
            Storage::NativeCopy(copy) => &raw mut *copy.bytes,
        }
    }
}

impl PinnedArrayBufferMut {
    /// Call on the JS thread after the job is done. If it wrote to a native copy, copies `len` bytes into the memory.
    #[inline]
    pub fn write_back(&mut self, len: usize) {
        if let Storage::NativeCopy(copy) = &self.storage {
            copy.write_back(len);
            self.storage = Storage::EMPTY;
        }
    }

    #[inline]
    pub fn slice_mut(&mut self) -> &mut [u8] {
        match &mut self.storage {
            // SAFETY: as in `slice`. `&mut self` enforces exclusive access through this pin.
            Storage::BackingStore(bytes) => unsafe { bytes.as_mut() },
            Storage::NativeCopy(copy) => &mut copy.bytes,
        }
    }
}

/// Owns one pin of a `JSC::ArrayBuffer` and one reference to it. Constructed and dropped on the JS thread.
#[repr(transparent)]
struct ArrayBufferPinGuard(NonNull<JSCArrayBuffer>);

impl ArrayBufferPinGuard {
    /// Also returns the byte range of `value` and whether it can be freed while pinned.
    fn pin(global: &JSGlobalObject, value: JSValue) -> Option<(Self, ArrayBuffer, bool)> {
        let (mut view, mut can_be_freed_while_pinned) = (ArrayBuffer::default(), false);
        let guard = JSC__JSValue__pinAndRefArrayBuffer(
            value,
            global,
            &mut view.ptr,
            &mut view.byte_len,
            &mut can_be_freed_while_pinned,
        )?;
        Some((guard, view, can_be_freed_while_pinned))
    }
}

impl Drop for ArrayBufferPinGuard {
    fn drop(&mut self) {
        // SAFETY: only C++ makes a guard, one for each `pinAndRef`.
        unsafe { JSC__ArrayBuffer__unpinAndDeref(self.0) };
    }
}

/// A pinned and GC-rooted JS ArrayBuffer/view whose range is read at each use. For the JS thread only.
pub struct ArrayBufferStrong {
    _guard: ArrayBufferPinGuard,
    value: StrongClearedDuringShutdown,
}

impl ArrayBufferStrong {
    /// `None` if `value` is not an ArrayBuffer/view or its buffer could not be materialized.
    pub fn pin_and_root(global: &JSGlobalObject, value: JSValue) -> Option<Self> {
        let (guard, ..) = ArrayBufferPinGuard::pin(global, value)?;
        Some(Self {
            _guard: guard,
            value: StrongClearedDuringShutdown::create(value, global),
        })
    }

    /// See [`ArrayBuffer::write_to_live`]. For a writer that runs after user JS.
    pub fn write_at(&mut self, offset: usize, bytes: &[u8]) -> Option<usize> {
        ArrayBuffer::write_to_live(self.value.get(), offset, bytes)
    }

    /// Re-reads the range. For a reader that runs after user JS.
    ///
    /// SAFETY: no JS runs while the result is borrowed (see [`ArrayBuffer::can_be_freed_while_pinned`]).
    pub unsafe fn current_slice(&self) -> &[u8] {
        let (mut ptr, mut byte_len) = (ptr::null_mut(), 0);
        JSC__JSValue__arrayBufferExtent(self.value.get(), &mut ptr, &mut byte_len);
        // SAFETY: JSC reports the view's own range, or null and 0, and only JS changes it.
        unsafe { bun_core::ffi::slice(ptr, byte_len) }
    }
}

/// Owns the pins and the GC root of the views that [`collect_buffer_spans`] visited.
pub struct BufferSpansGuard {
    _guards: Vec<ArrayBufferPinGuard>,
    _root: StrongClearedDuringShutdown,
}

/// Calls `append(view, bytes, is_wasm_memory, remaining_count)` per view; `false` means out of memory.
pub fn collect_buffer_spans<F: FnMut(JSValue, *mut [u8], bool, usize) -> bool>(
    global: &JSGlobalObject,
    value: JSValue,
    pin: bool,
    append: F,
) -> JsResult<Option<BufferSpansGuard>> {
    unsafe extern "C" fn trampoline<F: FnMut(JSValue, *mut [u8], bool, usize) -> bool>(
        ctx: *mut c_void,
        element: JSValue,
        data: *mut u8,
        byte_len: usize,
        is_wasm_memory: bool,
        remaining_count: usize,
        guard: Option<ArrayBufferPinGuard>,
    ) -> bool {
        // SAFETY: `ctx` is the tuple below, which nothing else accesses during the call.
        let (guards, append) = unsafe { &mut *ctx.cast::<(Vec<ArrayBufferPinGuard>, F)>() };
        if let Some(guard) = guard {
            if guards.try_reserve(remaining_count).is_err() {
                return false;
            }
            guards.push(guard);
        }
        let bytes = ptr::slice_from_raw_parts_mut(data, byte_len);
        append(element, bytes, is_wasm_memory, remaining_count)
    }

    let mut ctx = (Vec::<ArrayBufferPinGuard>::new(), append);
    let mut cell_to_root = JSValue::ZERO;
    crate::validation_scope!(scope, global);
    // SAFETY: C++ calls `trampoline` with `ctx`, one call at a time, and keeps neither.
    let status = unsafe {
        let ctx = (&raw mut ctx).cast();
        Bun__JSArray__collectBufferSpans(
            global,
            value,
            pin,
            &mut cell_to_root,
            ctx,
            trampoline::<F>,
        )
    };
    scope.assert_exception_presence_matches(status == -1);
    if status == 0 {
        return Ok((!cell_to_root.is_empty()).then(|| BufferSpansGuard {
            _guards: ctx.0,
            _root: StrongClearedDuringShutdown::create(cell_to_root, global),
        }));
    }
    // Unpin while the views are alive: nothing roots them, and creating the error can collect them.
    drop(ctx);
    Err(match status {
        -1 => JsError::Thrown,
        2 => global.throw_out_of_memory(),
        _ => global.throw_invalid_arguments(format_args!("Expected ArrayBufferView[]")),
    })
}

// ──────────────────────────────────────────────────────────────────────────
// BinaryType
// ──────────────────────────────────────────────────────────────────────────

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Hash, strum::IntoStaticStr)]
#[strum(serialize_all = "lowercase")]
pub enum BinaryType {
    Buffer,
    ArrayBuffer,
    Uint8Array,
    Uint8ClampedArray,
    Uint16Array,
    Uint32Array,
    Int8Array,
    Int16Array,
    Int32Array,
    Float16Array,
    Float32Array,
    Float64Array,
    BigInt64Array,
    BigUint64Array,
    // DataView,
}

bun_core::comptime_string_map! {
    pub(crate) static BINARY_TYPE_MAP: BinaryType = {
        b"ArrayBuffer" => BinaryType::ArrayBuffer,
        b"Buffer" => BinaryType::Buffer,
        // b"DataView" => BinaryType::DataView,
        b"Float32Array" => BinaryType::Float32Array,
        b"Float16Array" => BinaryType::Float16Array,
        b"Float64Array" => BinaryType::Float64Array,
        b"Int16Array" => BinaryType::Int16Array,
        b"Int32Array" => BinaryType::Int32Array,
        b"Int8Array" => BinaryType::Int8Array,
        b"Uint16Array" => BinaryType::Uint16Array,
        b"Uint32Array" => BinaryType::Uint32Array,
        b"Uint8Array" => BinaryType::Uint8Array,
        b"arraybuffer" => BinaryType::ArrayBuffer,
        b"buffer" => BinaryType::Buffer,
        // b"dataview" => BinaryType::DataView,
        b"float16array" => BinaryType::Float16Array,
        b"float32array" => BinaryType::Float32Array,
        b"float64array" => BinaryType::Float64Array,
        b"int16array" => BinaryType::Int16Array,
        b"int32array" => BinaryType::Int32Array,
        b"int8array" => BinaryType::Int8Array,
        b"nodebuffer" => BinaryType::Buffer,
        b"uint16array" => BinaryType::Uint16Array,
        b"uint32array" => BinaryType::Uint32Array,
        b"uint8array" => BinaryType::Uint8Array,
    };
}

impl BinaryType {
    pub(crate) fn to_typed_array_type(self) -> TypedArrayType {
        match self {
            BinaryType::Buffer => TypedArrayType::TypeNone,
            BinaryType::ArrayBuffer => TypedArrayType::TypeNone,
            BinaryType::Int8Array => TypedArrayType::TypeInt8,
            BinaryType::Int16Array => TypedArrayType::TypeInt16,
            BinaryType::Int32Array => TypedArrayType::TypeInt32,
            BinaryType::Uint8Array => TypedArrayType::TypeUint8,
            BinaryType::Uint8ClampedArray => TypedArrayType::TypeUint8Clamped,
            BinaryType::Uint16Array => TypedArrayType::TypeUint16,
            BinaryType::Uint32Array => TypedArrayType::TypeUint32,
            BinaryType::Float16Array => TypedArrayType::TypeFloat16,
            BinaryType::Float32Array => TypedArrayType::TypeFloat32,
            BinaryType::Float64Array => TypedArrayType::TypeFloat64,
            BinaryType::BigInt64Array => TypedArrayType::TypeBigInt64,
            BinaryType::BigUint64Array => TypedArrayType::TypeBigUint64,
        }
    }

    pub fn from_js_value(global: &JSGlobalObject, input: JSValue) -> JsResult<Option<BinaryType>> {
        if input.is_string() {
            return BINARY_TYPE_MAP.from_js(global, input);
        }

        Ok(None)
    }

    /// This clones bytes
    pub fn to_js(self, bytes: &[u8], global: &JSGlobalObject) -> JsResult<JSValue> {
        match self {
            BinaryType::Buffer => ArrayBuffer::create_buffer(global, bytes),
            BinaryType::ArrayBuffer => {
                ArrayBuffer::create::<{ JSType::ArrayBuffer }>(global, bytes)
            }
            BinaryType::Uint8Array => ArrayBuffer::create::<{ JSType::Uint8Array }>(global, bytes),

            // These aren't documented, but they are supported
            BinaryType::Uint8ClampedArray
            | BinaryType::Uint16Array
            | BinaryType::Uint32Array
            | BinaryType::Int8Array
            | BinaryType::Int16Array
            | BinaryType::Int32Array
            | BinaryType::Float16Array
            | BinaryType::Float32Array
            | BinaryType::Float64Array
            | BinaryType::BigInt64Array
            | BinaryType::BigUint64Array => {
                crate::host_fn::from_js_host_call(global, || {
                    // SAFETY: `global` is a live opaque ZST handle; `bytes` is a
                    // valid slice whose pointer/len are only read (copied) by C++.
                    unsafe {
                        Bun__createTypedArrayForCopy(
                            global,
                            self.to_typed_array_type(),
                            bytes.as_ptr().cast(),
                            bytes.len(),
                        )
                    }
                })
            }
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// TypedArrayType
// ──────────────────────────────────────────────────────────────────────────

// Note: keep in sync wih <JavaScriptCore/TypedArrayType.h>
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum TypedArrayType {
    TypeNone,
    TypeInt8,
    TypeUint8,
    TypeUint8Clamped,
    TypeInt16,
    TypeUint16,
    TypeInt32,
    TypeUint32,
    TypeFloat16,
    TypeFloat32,
    TypeFloat64,
    TypeBigInt64,
    TypeBigUint64,
    TypeDataView,
}

impl TypedArrayType {
    // LAYERING: `napi_typedarray_type` is defined in `bun_runtime` (a higher-tier
    // crate that depends on `bun_jsc`). The conversion lives next to its target
    // type as `napi_typedarray_type::from_typed_array_type` in
    // `bun_runtime::napi` to avoid the dep cycle.
}

// ──────────────────────────────────────────────────────────────────────────
// Free functions
// ──────────────────────────────────────────────────────────────────────────

/// Wrap caller-provided bytes in a JS `ArrayBuffer` without copying. JSC
/// adopts `ptr..ptr+len` as the backing store of the returned object and
/// calls `deallocator(ptr, deallocator_context)` exactly once on any
/// thread: when the object is collected, or before this returns `Err`
/// (a `len` above `MAX_ARRAY_BUFFER_SIZE` is a RangeError). Never, if
/// `deallocator` is `None`.
///
/// # Safety
///
/// - `ptr` must be valid for reads and writes of `len` bytes (JS code can do
///   both through the returned object) for the returned object's entire
///   lifetime: until the deallocator runs, or indefinitely when `deallocator`
///   is `None`. `ptr` may be null only when `len == 0`.
/// - `deallocator`, if `Some`, must be sound to call once with
///   `(ptr, deallocator_context)` on any thread, and `deallocator_context`
///   must remain valid until then.
pub(crate) unsafe fn make_array_buffer_with_bytes_no_copy(
    global: &JSGlobalObject,
    ptr: *mut c_void,
    len: usize,
    deallocator: JSTypedArrayBytesDeallocator,
    deallocator_context: *mut c_void,
) -> JsResult<JSValue> {
    crate::host_fn::from_js_host_call(global, || {
        // SAFETY: forwarded verbatim; the caller upholds this function's
        // contract (`ptr` valid for `len` bytes until `deallocator` runs).
        unsafe {
            Bun__makeArrayBufferWithBytesNoCopy(global, ptr, len, deallocator, deallocator_context)
        }
    })
}

/// Wrap caller-provided bytes in a JS typed array of `array_type` without
/// copying. JSC adopts `ptr..ptr+len` as the backing store of the returned
/// object and calls `deallocator(ptr, deallocator_context)` on any thread
/// when it is collected (never, if `deallocator` is `None`).
///
/// # Safety
///
/// Same contract as [`make_array_buffer_with_bytes_no_copy`].
pub unsafe fn make_typed_array_with_bytes_no_copy(
    global: &JSGlobalObject,
    array_type: TypedArrayType,
    ptr: *mut c_void,
    len: usize,
    deallocator: JSTypedArrayBytesDeallocator,
    deallocator_context: *mut c_void,
) -> JsResult<JSValue> {
    crate::host_fn::from_js_host_call(global, || {
        // SAFETY: forwarded verbatim; the caller upholds this function's
        // contract (`ptr` valid for `len` bytes until `deallocator` runs).
        unsafe {
            Bun__makeTypedArrayWithBytesNoCopy(
                global,
                array_type,
                ptr,
                len,
                deallocator,
                deallocator_context,
            )
        }
    })
}

// ──────────────────────────────────────────────────────────────────────────
// JSCArrayBuffer (opaque, corresponds to JSC::ArrayBuffer)
// ──────────────────────────────────────────────────────────────────────────

bun_opaque::opaque_handle! {
    /// Corresponds to `JSC::ArrayBuffer`.
    pub struct JSCArrayBuffer;
}

// SAFETY: `JSC__ArrayBuffer__ref`/`deref` operate on JSC's internal
// `RefCounted<ArrayBuffer>` count; the pointee remains alive while count > 0.
unsafe impl bun_ptr::ExternalSharedDescriptor for JSCArrayBuffer {
    unsafe fn ext_ref(this: *mut Self) {
        // SAFETY: trait contract.
        JSC__ArrayBuffer__ref(unsafe { &*this })
    }
    unsafe fn ext_deref(this: *mut Self) {
        // SAFETY: trait contract.
        unsafe { JSC__ArrayBuffer__deref(this) }
    }
}

impl JSCArrayBuffer {
    /// Creates a zeroed buffer that cannot be detached, resized or shared: its bytes are valid while a ref exists.
    pub fn create_undetachable(
        global: &JSGlobalObject,
        len: usize,
    ) -> JsResult<ExternalShared<Self>> {
        crate::call_null_is_throw(global, || JSC__ArrayBuffer__createUndetachable(global, len))
    }

    pub fn to_js(&self, global: &JSGlobalObject) -> JSValue {
        JSC__ArrayBuffer__toJS(self, global)
    }

    pub fn as_array_buffer(&self) -> ArrayBuffer {
        let mut out = core::mem::MaybeUninit::<ArrayBuffer>::uninit();
        // SAFETY: C++ fully initializes `out`.
        unsafe {
            JSC__ArrayBuffer__asBunArrayBuffer(self, out.as_mut_ptr());
            out.assume_init()
        }
    }
}
