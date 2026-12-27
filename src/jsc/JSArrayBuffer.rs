use core::mem::{ManuallyDrop, MaybeUninit};
use core::ptr::NonNull;

use bun_core::ffi::FfiSlice;
use bun_core::strings::{self, CodeUnits, EncodeIntoResult};
use bun_core::vec::{BorrowedBuf, BorrowedCursor};
use bun_core::{AllocError, RacyBytes};

use crate::array_buffer::{Bun__allocUint8ArrayForCopy, JSC__ArrayBuffer__tryCreateUninitialized};
use crate::bindgen::{self, BufferSource, Fresh, FreshIfFillable, JsHeap, JsLocal, JsScope, Maybe};
use crate::{JSCArrayBuffer, JSGlobalObject, JSStringView, JSType, JsResult};

bun_opaque::opaque_handle! {
    /// An `ArrayBuffer` or a `SharedArrayBuffer`.
    pub struct JSArrayBuffer;
    /// A typed array or a `DataView`.
    pub struct JSArrayBufferView;
    pub struct RawArrayBufferContents;
}

bun_opaque::owned_handle! {
    /// The memory of an `ArrayBuffer`, between two owners.
    pub ArrayBufferContents(RawArrayBufferContents) => JSC__ArrayBufferContents__delete;
}

// SAFETY: it belongs to no VM, and any thread can free it: who takes the memory of an addon out of its untransferable buffer, or gives `bun:ffi` a pointer, answers for it. What takes a `&RawArrayBufferContents` only reads it.
unsafe impl Send for ArrayBufferContents {}
// SAFETY: as above.
unsafe impl Sync for ArrayBufferContents {}

/// The [`JSType`] of a [`JSArrayBufferView`].
#[repr(transparent)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct ViewType(JSType);

impl ViewType {
    #[inline]
    pub const fn from_js_type(kind: JSType) -> Option<Self> {
        if kind.0 >= JSType::MIN_TYPED_ARRAY.0 && kind.0 <= JSType::MAX_TYPED_ARRAY.0 {
            Some(Self(kind))
        } else {
            None
        }
    }

    #[inline]
    pub fn element_size(self) -> u64 {
        JSC__elementSize(self)
    }

    #[inline]
    pub fn is_data_view(self) -> bool {
        self.0 == JSType::DataView
    }
}

type Buffer<'a> = JsLocal<'a, JSArrayBuffer>;
type View<'a> = JsLocal<'a, JSArrayBufferView>;
type NewView<'h, 'a> = JsLocal<'a, Fresh<'h, JSArrayBufferView>>;

unsafe extern "C" {
    safe fn JSC__elementSize(kind: ViewType) -> u64;
    safe fn JSC__JSArrayBuffer__byteLength(buffer: Buffer<'_>) -> u64;
    safe fn JSC__JSArrayBuffer__maxByteLength(buffer: Buffer<'_>) -> u64;
    safe fn JSC__JSArrayBuffer__isDetached(buffer: Buffer<'_>) -> bool;
    safe fn JSC__JSArrayBuffer__isShared(buffer: Buffer<'_>) -> bool;
    safe fn JSC__JSArrayBuffer__isResizableOrGrowableShared(buffer: Buffer<'_>) -> bool;
    safe fn JSC__JSArrayBuffer__isWasmMemory(buffer: Buffer<'_>) -> bool;
    safe fn JSC__JSArrayBuffer__tryCopy<'a>(
        buffer: Buffer<'a>,
        heap: &JsHeap<'a>,
    ) -> Maybe<'a, JSArrayBuffer>;
    safe fn JSC__JSArrayBuffer__tryShareContents(buffer: Buffer<'_>)
    -> Option<ArrayBufferContents>;
    safe fn JSC__JSArrayBuffer__tryTransferContents(
        buffer: Buffer<'_>,
        global: &JSGlobalObject,
    ) -> Option<ArrayBufferContents>;
    safe fn JSC__JSArrayBuffer__tryCreate<'a>(
        heap: &JsHeap<'a>,
        bytes: &RacyBytes<'_>,
    ) -> Maybe<'a, JSArrayBuffer>;
    safe fn JSC__JSArrayBuffer__tryCreateResizable<'a>(
        heap: &JsHeap<'a>,
        bytes: &RacyBytes<'_>,
        max_byte_length: u64,
    ) -> Maybe<'a, JSArrayBuffer>;
    safe fn JSC__JSArrayBuffer__tryAdopt<'a>(
        heap: &JsHeap<'a>,
        contents: ArrayBufferContents,
    ) -> Maybe<'a, JSArrayBuffer>;
    safe fn JSC__JSArrayBufferView__byteOffsetRaw(view: View<'_>) -> u64;
    safe fn JSC__JSArrayBufferView__byteLengthRaw(view: View<'_>) -> u64;
    safe fn JSC__JSArrayBufferView__isDetached(view: View<'_>) -> bool;
    safe fn JSC__JSArrayBufferView__isShared(view: View<'_>) -> bool;
    safe fn JSC__JSArrayBufferView__isResizableOrGrowableShared(view: View<'_>) -> bool;
    safe fn JSC__JSArrayBufferView__isOutOfBounds(view: View<'_>) -> bool;
    safe fn JSC__JSArrayBufferView__isAutoLength(view: View<'_>) -> bool;
    safe fn JSC__JSArrayBufferView__hasArrayBuffer(view: View<'_>) -> bool;
    fn JSC__JSArrayBufferView__buffer<'a>(
        view: View<'a>,
        heap: &JsHeap<'a>,
    ) -> Maybe<'a, JSArrayBuffer>;
    safe fn JSC__JSArrayBufferView__create<'a>(
        heap: &JsHeap<'a>,
        kind: ViewType,
        buffer: Buffer<'a>,
        byte_offset: u64,
        length: Option<&u64>,
    ) -> Maybe<'a>;
    safe fn JSC__JSArrayBufferView__createOfContents<'a>(
        heap: &JsHeap<'a>,
        kind: ViewType,
        contents: ArrayBufferContents,
        byte_offset: u64,
        length: u64,
    ) -> Maybe<'a>;
    safe fn JSC__JSTypedArray__createFromBytes<'h, 'a>(
        heap: &'h JsHeap<'a>,
        kind: ViewType,
        bytes: &RacyBytes<'_>,
    ) -> Maybe<'a, Fresh<'h, JSArrayBufferView>>;
    safe fn JSC__JSTypedArray__copy<'h, 'a>(
        source: View<'a>,
        heap: &'h JsHeap<'a>,
    ) -> Maybe<'a, Fresh<'h, JSArrayBufferView>>;
    fn JSC__BufferSource__copyBytes(
        source: JsLocal<'_, BufferSource>,
        destination: *mut u8,
        capacity: usize,
    ) -> usize;
    fn JSC__BufferSource__contents(source: JsLocal<'_, BufferSource>, contents: &mut RacyBytes<'_>);
    safe fn JSBuffer__createWithArrayBuffer<'a>(
        heap: &JsHeap<'a>,
        backing_store: &JSCArrayBuffer,
    ) -> Maybe<'a, BufferSource>;
    fn JSC__JSArrayBufferView__bytes(view: View<'_>, length: &mut usize) -> *mut u8;
    safe fn JSC__ArrayBuffer__tryAllocateData(length: usize) -> Option<NonNull<u8>>;
    fn JSC__ArrayBuffer__freeData(data: NonNull<u8>);
    fn JSC__JSArrayBuffer__tryAdoptData<'a>(
        heap: &JsHeap<'a>,
        data: NonNull<u8>,
        length: usize,
    ) -> Maybe<'a, JSArrayBuffer>;
    fn JSC__JSArrayBuffer__adoptAsShared<'a>(
        default_realm: &JsHeap<'a>,
        bytes: &FfiSlice<'_, u8>,
        as_node_buffer: bool,
    ) -> Maybe<'a>;
    safe fn JSC__BufferSource__tryCopyContents(
        source: JsLocal<'_, BufferSource>,
    ) -> Option<ArrayBufferContents>;
    safe fn JSC__ArrayBufferContents__tryClone(
        contents: &RawArrayBufferContents,
    ) -> Option<ArrayBufferContents>;
    safe fn JSC__ArrayBufferContents__byteLength(contents: &RawArrayBufferContents) -> usize;
    fn JSC__ArrayBufferContents__delete(contents: *mut RawArrayBufferContents);
}

impl<'a> Buffer<'a> {
    #[inline]
    pub fn byte_length(self) -> u64 {
        JSC__JSArrayBuffer__byteLength(self)
    }

    /// `None` if it cannot change its length.
    #[inline]
    pub fn max_byte_length(self) -> Option<u64> {
        JSC__JSArrayBuffer__isResizableOrGrowableShared(self)
            .then(|| JSC__JSArrayBuffer__maxByteLength(self))
    }

    #[inline]
    pub fn is_detached(self) -> bool {
        JSC__JSArrayBuffer__isDetached(self)
    }

    #[inline]
    pub fn is_shared(self) -> bool {
        JSC__JSArrayBuffer__isShared(self)
    }

    #[inline]
    pub fn is_wasm_memory(self) -> bool {
        JSC__JSArrayBuffer__isWasmMemory(self)
    }

    pub fn try_copy(self, heap: &JsHeap<'a>) -> Option<Self> {
        JSC__JSArrayBuffer__tryCopy(self, heap).get()
    }

    /// Of a `SharedArrayBuffer`.
    pub fn try_share_contents(self) -> Option<ArrayBufferContents> {
        JSC__JSArrayBuffer__tryShareContents(self)
    }

    /// Detaches it, unless native code has pinned it. Then it is a copy.
    pub fn try_transfer_contents(self, cx: &mut JsScope<'a>) -> Option<ArrayBufferContents> {
        JSC__JSArrayBuffer__tryTransferContents(self, cx.global())
    }
}

impl<'a> View<'a> {
    #[inline]
    pub fn view_type(self) -> ViewType {
        ViewType(self.to_js().js_type())
    }

    /// As it was created.
    #[inline]
    pub fn raw_byte_offset(self) -> u64 {
        JSC__JSArrayBufferView__byteOffsetRaw(self)
    }

    /// As it was created.
    #[inline]
    pub fn raw_byte_length(self) -> u64 {
        JSC__JSArrayBufferView__byteLengthRaw(self)
    }

    #[inline]
    pub fn is_detached(self) -> bool {
        JSC__JSArrayBufferView__isDetached(self)
    }

    #[inline]
    pub fn is_shared(self) -> bool {
        JSC__JSArrayBufferView__isShared(self)
    }

    /// Whether its buffer can change its length.
    #[inline]
    pub fn is_resizable(self) -> bool {
        JSC__JSArrayBufferView__isResizableOrGrowableShared(self)
    }

    #[inline]
    pub fn is_out_of_bounds(self) -> bool {
        JSC__JSArrayBufferView__isOutOfBounds(self)
    }

    #[inline]
    pub fn is_auto_length(self) -> bool {
        JSC__JSArrayBufferView__isAutoLength(self)
    }

    /// A typed array gets its `ArrayBuffer` when something asks for it, and its bytes can move there.
    #[inline]
    pub fn has_buffer(self) -> bool {
        JSC__JSArrayBufferView__hasArrayBuffer(self)
    }

    #[inline]
    pub fn buffer(self, cx: &mut JsScope<'a>) -> JsResult<Buffer<'a>> {
        self.ask_for_buffer(&cx.heap)
    }

    #[inline]
    pub fn existing_buffer(self, heap: &JsHeap<'a>) -> JsResult<Option<Buffer<'a>>> {
        (self.has_buffer().then(|| self.ask_for_buffer(heap))).transpose()
    }

    #[inline]
    fn ask_for_buffer(self, heap: &JsHeap<'a>) -> JsResult<Buffer<'a>> {
        // SAFETY: the caller has all of the scope, or the bytes stay, or they are new and only borrowed by what keeps them.
        heap.empty_is_throw(|| unsafe { JSC__JSArrayBufferView__buffer(self, heap) })
    }

    /// As many characters as fit. Unpaired surrogates become U+FFFD.
    #[inline]
    pub fn write_utf8(self, _: &mut JsScope<'a>, text: &JSStringView<'_>) -> EncodeIntoResult {
        let mut length = 0;
        // SAFETY: the caller has all of the scope, so nothing borrows the bytes. They are only written, and are no characters of a string.
        let to = unsafe {
            let start = JSC__JSArrayBufferView__bytes(self, &mut length);
            bun_core::ffi::slice_mut(start, length)
        };
        let result = match text.to_encoded_slice().code_units() {
            CodeUnits::U8(latin1) => strings::copy_latin1_into_utf8(to, latin1),
            CodeUnits::U16(utf16) => strings::copy_utf16_into_utf8(to, utf16),
        };
        self.keep_alive();
        result
    }

    /// Without an `ArrayBuffer`. Aborts if it is a `DataView`, or if its buffer can change its length.
    pub fn copy_typed_array<'h>(self, heap: &'h JsHeap<'a>) -> JsResult<NewView<'h, 'a>> {
        heap.empty_is_throw(|| JSC__JSTypedArray__copy(self, heap))
    }
}

impl<'a> JsLocal<'a, FreshIfFillable<'_>> {
    pub fn buffer_if_view(self, heap: &JsHeap<'a>) -> JsResult<Option<Buffer<'a>>> {
        let view: Option<View<'a>> = self.downcast();
        view.map(|it| it.ask_for_buffer(heap)).transpose()
    }
}

/// The bytes of a buffer, which stay where they are while the heap is borrowed.
pub struct BufferBytesGuard<'h, 'a> {
    owner: JsLocal<'a, BufferSource>,
    bytes: RacyBytes<'h>,
}

impl BufferBytesGuard<'_, '_> {
    #[inline]
    pub fn as_racy_bytes(&self) -> RacyBytes<'_> {
        self.bytes
    }

    #[inline]
    pub fn as_slice(&self) -> &[u8] {
        // SAFETY: as in `with_bytes`.
        unsafe { bun_core::ffi::slice(self.bytes.as_ptr(), self.bytes.len()) }
    }
}

impl Drop for BufferBytesGuard<'_, '_> {
    #[inline]
    fn drop(&mut self) {
        self.owner.keep_alive();
        core::hint::black_box(self.bytes);
    }
}

impl<'a> JsLocal<'a> {
    /// A `SharedArrayBuffer` too.
    #[inline]
    pub fn as_buffer_source(self) -> Option<JsLocal<'a, BufferSource>> {
        (self.downcast::<JSArrayBufferView>().map(JsLocal::upcast))
            .or_else(|| self.downcast::<JSArrayBuffer>().map(JsLocal::upcast))
    }
}

impl JsLocal<'_, BufferSource> {
    pub fn is_detached(self) -> bool {
        match self.downcast::<JSArrayBufferView>() {
            Some(view) => view.is_detached(),
            None => (self.downcast::<JSArrayBuffer>()).is_some_and(|it| it.is_detached()),
        }
    }
}

/// For bytes that another thread can write meanwhile.
impl<'a> JsLocal<'a, BufferSource> {
    /// Zero if it is detached or out of bounds.
    #[inline]
    pub(crate) fn current_byte_length(self) -> usize {
        let mut bytes = RacyBytes::from(&[][..]);
        // SAFETY: the bytes are not read.
        unsafe { JSC__BufferSource__contents(self, &mut bytes) };
        bytes.len()
    }

    #[inline]
    pub fn with_racy_bytes<R>(self, heap: &JsHeap<'a>, f: impl FnOnce(RacyBytes<'_>) -> R) -> R {
        f(self.bytes_guard(heap).as_racy_bytes())
    }

    #[inline]
    pub fn bytes_guard<'h>(self, _: &'h JsHeap<'a>) -> BufferBytesGuard<'h, 'a> {
        let mut bytes = RacyBytes::from(&[][..]);
        // SAFETY: as in `with_bytes`, and the result holds `self`. Another thread can only add to the memory.
        unsafe { JSC__BufferSource__contents(self, &mut bytes) };
        BufferBytesGuard { owner: self, bytes }
    }

    /// As many as fit. Returns how many.
    #[inline]
    pub fn copy_bytes_to(self, to: &mut [u8]) -> usize {
        // SAFETY: C++ writes `to.len()` bytes at most.
        unsafe { JSC__BufferSource__copyBytes(self, to.as_mut_ptr(), to.len()) }
    }

    /// As many as `to` has room for, and `max` at most.
    pub fn append_bytes_to(self, to: &mut Vec<u8>, max: usize) {
        let spare = to.spare_capacity_mut();
        let room = max.min(spare.len());
        // SAFETY: C++ writes `room` bytes at most, and returns how many.
        unsafe {
            let written = JSC__BufferSource__copyBytes(self, spare.as_mut_ptr().cast(), room);
            to.set_len(to.len() + written);
        }
    }

    pub fn try_copy_contents(self) -> Option<ArrayBufferContents> {
        JSC__BufferSource__tryCopyContents(self)
    }
}

/// The memory of an `ArrayBuffer` that does not exist yet, for any thread to fill. What does not become a part of one is zeroed.
pub(crate) struct UnexposedBuffer(NonNull<[u8]>);

// SAFETY: it belongs to no VM, nothing else points to it, and any thread can free it.
unsafe impl Send for UnexposedBuffer {}

impl UnexposedBuffer {
    /// `length` bytes: `start`, and then zeros.
    pub(crate) fn try_padded(start: &[u8], length: usize) -> Option<Self> {
        let padding = length.checked_sub(start.len())?;
        let data = JSC__ArrayBuffer__tryAllocateData(length)?;
        // SAFETY: together, all of the new allocation.
        unsafe {
            data.as_ptr()
                .copy_from_nonoverlapping(start.as_ptr(), start.len());
            data.add(start.len()).write_bytes(0, padding);
        }
        Some(Self(NonNull::slice_from_raw_parts(data, length)))
    }

    pub(crate) fn bytes(&mut self) -> &mut [u8] {
        // SAFETY: `self` owns them, and they are initialized.
        unsafe { self.0.as_mut() }
    }

    /// Of the first `length` bytes.
    pub(crate) fn try_into_js<'a>(
        mut self,
        heap: &JsHeap<'a>,
        length: usize,
    ) -> Option<Buffer<'a>> {
        /// The padding or the tag of a cipher. The garbage collector counts only `length` bytes.
        const MAX_UNUSED_LENGTH: usize = 16;
        let (used, unused) = self.bytes().split_at_mut_checked(length)?;
        if unused.len() > MAX_UNUSED_LENGTH {
            return heap.try_create_array_buffer((&*used).into());
        }
        bun_alloc::secure_zero(unused);
        // SAFETY: it has that many, and C++ takes over the allocation whether or not it fails.
        unsafe { JSC__JSArrayBuffer__tryAdoptData(heap, ManuallyDrop::new(self).0.cast(), length) }
            .get()
    }
}

impl Drop for UnexposedBuffer {
    fn drop(&mut self) {
        bun_alloc::secure_zero(self.bytes());
        // SAFETY: `self` owns it.
        unsafe { JSC__ArrayBuffer__freeData(self.0.cast()) }
    }
}

impl ArrayBufferContents {
    pub fn byte_length(&self) -> usize {
        JSC__ArrayBufferContents__byteLength(self)
    }

    /// The same memory if it is shared, a copy if not.
    pub fn try_clone(&self) -> Option<Self> {
        JSC__ArrayBufferContents__tryClone(self)
    }

    pub fn try_into_js<'a>(self, heap: &JsHeap<'a>) -> Option<Buffer<'a>> {
        JSC__JSArrayBuffer__tryAdopt(heap, self).get()
    }

    /// As [`JsHeap::create_view`]. The object for its buffer is created when something asks for it.
    pub fn into_view<'a>(
        self,
        heap: &JsHeap<'a>,
        kind: ViewType,
        byte_offset: u64,
        length: u64,
    ) -> JsResult<JsLocal<'a>> {
        heap.empty_is_throw(|| {
            JSC__JSArrayBufferView__createOfContents(heap, kind, self, byte_offset, length)
        })
    }
}

/// What JavaScript gets for shared memory.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum SharedBytesAs {
    SharedArrayBuffer,
    Buffer,
}

impl<'a> JsHeap<'a> {
    /// It takes over the allocation of `bytes`, of which there are some.
    pub fn share_bytes(&self, bytes: Vec<u8>, kind: SharedBytesAs) -> JsResult<JsLocal<'a>> {
        assert!(!bytes.is_empty());
        let (realm, bytes) = (self.default_realm(), FfiSlice::new(bytes.leak()));
        // SAFETY: the global allocator has them, and nothing else does.
        self.empty_is_throw(|| unsafe {
            JSC__JSArrayBuffer__adoptAsShared(realm, &bytes, kind == SharedBytesAs::Buffer)
        })
    }

    pub fn try_create_array_buffer(&self, bytes: RacyBytes<'_>) -> Option<Buffer<'a>> {
        JSC__JSArrayBuffer__tryCreate(self, &bytes).get()
    }

    pub fn try_create_resizable_array_buffer(
        &self,
        bytes: RacyBytes<'_>,
        max_byte_length: u64,
    ) -> Option<Buffer<'a>> {
        JSC__JSArrayBuffer__tryCreateResizable(self, &bytes, max_byte_length).get()
    }

    /// `null` if that is no part of `buffer`. Aborts without a `length` unless `buffer` can change its length.
    pub fn create_view(
        &self,
        kind: ViewType,
        buffer: Buffer<'a>,
        byte_offset: u64,
        length: Option<u64>,
    ) -> JsResult<JsLocal<'a>> {
        self.empty_is_throw(|| {
            JSC__JSArrayBufferView__create(self, kind, buffer, byte_offset, length.as_ref())
        })
    }

    /// # Safety
    /// JavaScript only gets the array once all of the bytes are written. The array is kept alive while they are in use.
    #[inline]
    pub(crate) unsafe fn allocate_uint8_array<'b>(
        &self,
        length: usize,
    ) -> JsResult<(JsLocal<'a, BufferSource>, &'b mut [MaybeUninit<u8>])> {
        let mut start = core::ptr::null_mut();
        // SAFETY: it only allocates or throws. The array has `length` bytes, and nothing else has the array.
        unsafe {
            let global = self.global();
            let array = crate::call_zero_is_throw(global, || {
                Bun__allocUint8ArrayForCopy(global, length, &mut start)
            })?;
            let bytes = bun_core::ffi::slice_mut(start.cast(), length);
            Ok((JsLocal::from_extern(array, self), bytes))
        }
    }

    /// Aborts unless `fill` writes `length` bytes.
    #[inline]
    pub fn create_uint8_array_with(
        &self,
        length: usize,
        fill: impl FnOnce(BorrowedCursor<'_, u8>),
    ) -> JsResult<JsLocal<'a, BufferSource>> {
        // SAFETY: it is returned below the assertion.
        let (array, bytes) = unsafe { self.allocate_uint8_array(length)? };
        let mut bytes = BorrowedBuf::from(bytes);
        fill(bytes.unfilled());
        assert!(bytes.len() == length);
        array.keep_alive();
        Ok(array)
    }

    /// As [`create_non_moving_buffer`](Self::create_non_moving_buffer), of what `fill` writes. `None` if it returns `false`.
    #[inline]
    pub fn create_non_moving_buffer_with(
        &self,
        capacity: usize,
        fill: impl FnOnce(BorrowedCursor<'_, u8>) -> bool,
    ) -> bindgen::Result<'a, Option<JsLocal<'a, BufferSource>>> {
        if capacity == 0 {
            let fill_succeeded = fill(BorrowedBuf::from(&mut [0; 0][..]).unfilled());
            return fill_succeeded.then(|| self.create_buffer(&[])).transpose();
        }
        let mut start = core::ptr::null_mut();
        // SAFETY: it has `capacity` bytes, and JavaScript only gets it if all are written.
        let (backing_store, bytes) = unsafe {
            let backing_store = JSC__ArrayBuffer__tryCreateUninitialized(capacity, &mut start);
            let backing_store = backing_store.ok_or(AllocError)?;
            let bytes = bun_core::ffi::slice_mut(start.cast::<MaybeUninit<u8>>(), capacity);
            (backing_store, bytes)
        };
        let mut bytes = BorrowedBuf::from(bytes);
        let fill_succeeded = fill(bytes.unfilled());
        let result = if fill_succeeded && bytes.len() == capacity {
            // The cell comes last: the next call reuses what a collection frees here before the allocator purges it.
            match self.empty_is_throw(|| JSBuffer__createWithArrayBuffer(self, &backing_store)) {
                Ok(buffer) => return Ok(Some(buffer)),
                Err(error) => Err(error.into()),
            }
        } else {
            (fill_succeeded.then(|| self.create_non_moving_buffer(bytes.filled()))).transpose()
        };
        bun_core::secure_zero(bytes.filled_mut());
        result
    }

    /// Unlike those of [`create_buffer`](Self::create_buffer), its bytes never move, so a later `fill(0)` reaches them.
    pub fn create_non_moving_buffer(
        &self,
        bytes: &[u8],
    ) -> bindgen::Result<'a, JsLocal<'a, BufferSource>> {
        let buffer = self.create_non_moving_buffer_with(bytes.len(), |mut out| {
            out.append(bytes);
            true
        });
        Ok(buffer?.unwrap())
    }

    /// Without an `ArrayBuffer`. Aborts if `kind` is that of a `DataView`.
    pub fn create_typed_array(
        &self,
        kind: ViewType,
        bytes: RacyBytes<'_>,
    ) -> JsResult<NewView<'_, 'a>> {
        self.empty_is_throw(|| JSC__JSTypedArray__createFromBytes(self, kind, &bytes))
    }
}
