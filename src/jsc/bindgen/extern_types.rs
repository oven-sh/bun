//! Rust side of `src/jsc/bindings/Bindgen/Extern*.h`. The generated conversion that reads a value takes ownership.

use core::ffi::{c_uint, c_void};
use core::ptr::NonNull;

use bun_core::ffi::FfiSlice;

use super::{Callable, JsHeap, JsLocal, Maybe};
use crate::{JSGlobalObject, JSObject, JSValue};

/// `WTF::StringImpl*` carrying one ref, or null.
pub type ExternString = *mut bun_core::WTFStringImplStruct;

/// A WTF-backed `String` is never empty, as in `Bun::toString`.
#[inline]
pub fn adopt_string(ptr: ExternString) -> bun_core::String {
    let string = bun_core::String::adopt_wtf_impl(ptr);
    if string.is_empty() {
        return bun_core::String::EMPTY;
    }
    string
}

/// # Safety
/// As [`ExternString`] says.
#[inline]
pub unsafe fn adopt_wtf_string(ptr: ExternString) -> bun_core::WTFString {
    if ptr.is_null() {
        return bun_core::WTFString::empty();
    }
    // SAFETY: forwarded.
    unsafe { bun_core::WTFString::adopt(ptr) }
}

/// The characters of a JS string that the C++ host function's frame keeps alive until it returns.
#[repr(transparent)]
#[derive(Clone, Copy)]
pub struct ExternStringView(bun_core::EncodedSlice<'static>);
impl ExternStringView {
    /// # Safety
    /// The host function that passed this is the call `heap` belongs to.
    #[inline(always)]
    pub unsafe fn get<'a>(self, _: &JsHeap<'a>) -> bun_core::StringView<'a> {
        bun_core::StringView::from_encoded(self.0)
    }
}

/// What `std::optional<T>` lowers to.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct ExternOptional<T: Copy> {
    data: ExternOptionalData<T>,
    tag: u8,
}
#[repr(C)]
#[derive(Clone, Copy)]
union ExternOptionalData<T: Copy> {
    none: u8,
    some: T,
}
impl<T: Copy> ExternOptional<T> {
    #[inline(always)]
    pub fn get(self) -> Option<T> {
        if self.tag == 0 {
            return None;
        }
        // SAFETY: C++ initialized the alternative `tag` names.
        Some(unsafe { self.data.some })
    }
}

/// A mimalloc buffer this side now owns.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct ExternVector<T: Copy> {
    data: *mut T,
    length: c_uint,
    capacity: c_uint,
}
impl<T: Copy> ExternVector<T> {
    /// The buffer becomes the `Vec`, where the global allocator is the one C++ used.
    ///
    /// # Safety
    /// No copy of `self` is used again.
    #[inline]
    pub unsafe fn into_vec(self) -> Vec<T> {
        if !bun_alloc::USE_MIMALLOC || self.data.is_null() {
            // SAFETY: forwarded.
            return unsafe { self.into_vec_with(|item| item) };
        }
        // SAFETY: a mimalloc buffer of `capacity` elements, `length` of them initialized; ownership was transferred.
        unsafe { Vec::from_raw_parts(self.data, self.length as usize, self.capacity as usize) }
    }

    /// Converts every element and frees the buffer.
    ///
    /// # Safety
    /// As [`into_vec`](Self::into_vec).
    #[inline]
    pub unsafe fn into_vec_with<U>(self, mut convert: impl FnMut(T) -> U) -> Vec<U> {
        if self.data.is_null() {
            return Vec::new();
        }
        // SAFETY: C++ initialized `length` elements.
        let items = unsafe { core::slice::from_raw_parts(self.data, self.length as usize) };
        let result = items.iter().map(|item| convert(*item)).collect();
        // SAFETY: allocated by `Bun::MimallocMalloc`; ownership was transferred.
        unsafe { bun_alloc::basic::free_without_size(self.data.cast()) };
        result
    }
}

/// Bytes in the C++ host function's frame, or in a JS value that frame keeps alive, until it returns. Another thread can write those of a shared buffer.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct ExternBytes {
    data: *const u8,
    length: usize,
}
impl ExternBytes {
    /// # Safety
    /// The host function that passed this is the call `heap` belongs to.
    #[inline(always)]
    pub unsafe fn get<'a>(self, _: &JsHeap<'a>) -> &'a [u8] {
        // SAFETY: C++ never passes a null pointer for a present value.
        unsafe { core::slice::from_raw_parts(self.data, self.length) }
    }
    /// # Safety
    /// As [`get`](Self::get).
    #[inline(always)]
    pub unsafe fn get_optional<'a>(self, heap: &JsHeap<'a>) -> Option<&'a [u8]> {
        if self.data.is_null() {
            return None;
        }
        // SAFETY: forwarded.
        Some(unsafe { self.get(heap) })
    }
}

/// Arguments in the caller's frame, which holds them until the host function returns.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct ExternVariadicArguments {
    data: *const JSValue,
    length: usize,
}
impl ExternVariadicArguments {
    /// # Safety
    /// The host function that passed this is the call `heap` belongs to.
    #[inline(always)]
    pub unsafe fn get<'a>(self, _: &JsHeap<'a>) -> &'a [JsLocal<'a>] {
        // SAFETY: C++ never passes a null pointer, and the frame holds the values.
        unsafe { JsLocal::slice_from_raw_parts(self.data, self.length) }
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct ExternWithValue<T: Copy> {
    pub converted: T,
    pub value: JSValue,
}

unsafe extern "C" {
    /// `value` is a `BufferSource`, or holds a `Blob` whose bytes are in memory.
    pub(super) safe fn Bun__Bindgen__bytesOfBlobOrBuffer(value: JSValue) -> ExternBytes;
    /// As above. Always sets `is_shared`.
    pub(super) safe fn Bun__Bindgen__bytesOfBlobOrBufferAndIsShared(
        value: JSValue,
        is_shared: &mut bool,
    ) -> ExternBytes;
    pub(super) fn Bun__Bindgen__constructArrayFromValues(
        global: *mut JSGlobalObject,
        values: *const JSValue,
        count: usize,
    ) -> JSValue;
    pub(super) fn Bun__Bindgen__createNullPrototypeObject(
        global: *mut JSGlobalObject,
        first_member_name_index: u32,
        values: *const JSValue,
        count: usize,
    ) -> JSValue;
    pub(super) fn Bun__Bindgen__createObjectOfTwo(
        global: *mut JSGlobalObject,
        first_member_name_index: u32,
        dictionary_index: u32,
        first: JSValue,
        second: JSValue,
    ) -> JSValue;
    pub(super) fn Bun__Bindgen__createObject(
        global: *mut JSGlobalObject,
        first_member_name_index: u32,
        dictionary_index: u32,
        has_every_member: bool,
        values: *const JSValue,
        count: usize,
    ) -> JSValue;
    pub(super) fn Bun__Bindgen__enumerationValueToJS(
        global: *mut JSGlobalObject,
        index: u32,
    ) -> JSValue;
    pub(super) safe fn Bun__Bindgen__exceptionPresenceMatches(
        global: &JSGlobalObject,
        should_have_exception: bool,
    ) -> bool;
    pub(super) fn Bun__Bindgen__putRecordEntry(
        global: &JSGlobalObject,
        record: JSValue,
        key: *const u8,
        key_length: usize,
        value: JSValue,
    ) -> bool;
    pub(super) safe fn Bun__Bindgen__tryCopyString(
        global: &JSGlobalObject,
        text: &bun_core::EncodedSlice<'_>,
    ) -> JSValue;
    pub(super) fn Bun__Bindgen__constructorForClass(
        global: &JSGlobalObject,
        class_index: u32,
    ) -> JSValue;
    pub(super) safe fn Bun__Bindgen__mayHaveToStop(heap: &JsHeap<'_>) -> bool;
    pub(super) safe fn Bun__Bindgen__isWithinHeapLimit(heap: &JsHeap<'_>) -> bool;
    pub(super) safe fn Bun__Bindgen__defaultGlobalObject<'h, 'a>(
        heap: &'h JsHeap<'a>,
    ) -> &'h JsHeap<'a>;
    pub(super) safe fn JSC__JSObject__realmMayBeNull(
        object: JsLocal<'_, JSObject>,
    ) -> Option<NonNull<JSGlobalObject>>;
    pub(super) safe fn JSC__JSObject__callDirectly<'a>(
        function: JsLocal<'a, Callable>,
        heap: &JsHeap<'a>,
        this: JsLocal<'a>,
        arguments: &FfiSlice<'_, JSValue>,
    ) -> Maybe<'a>;
    pub(super) safe fn JSC__JSObject__call<'a>(
        function: JsLocal<'a, Callable>,
        global: &JSGlobalObject,
        this: JsLocal<'a>,
        arguments: &FfiSlice<'_, JSValue>,
    ) -> Maybe<'a>;
    pub(super) safe fn Bun__Bindgen__throwToCaller(global: &JSGlobalObject, value: JSValue);
    pub(super) safe fn JSC__JSObject__callOrReport<'a>(
        function: JsLocal<'a, Callable>,
        global: &JSGlobalObject,
        this: JsLocal<'a>,
        arguments: &FfiSlice<'_, JSValue>,
        is_stopped: &mut bool,
    ) -> Maybe<'a>;
    pub(super) fn JSC__JSObject__forEachWithIteratorMethod(
        iterable: JsLocal<'_, JSObject>,
        global: &JSGlobalObject,
        method: JsLocal<'_, Callable>,
        context: *mut c_void,
        callback: *const c_void,
    );
    /// Aborts if `error` is none.
    pub(super) safe fn JSC__ErrorInstance__putUnderAtom<'a>(
        error: JSValue,
        heap: &JsHeap<'a>,
        name: JsLocal<'a, crate::JSAtomString>,
        value: JsLocal<'a>,
    );
    pub(super) safe fn JSC__createStackOverflowError(heap: &JsHeap<'_>) -> JSValue;
    pub(super) safe fn WebCore__createNotEnoughArgumentsError(heap: &JsHeap<'_>) -> JSValue;
    /// `unthrown`, or what is pending if that is empty. False if it took a termination.
    pub(super) safe fn WebCore__reportException(global: &JSGlobalObject, unthrown: JSValue)
    -> bool;
    pub(super) fn Bun__Bindgen__globalObjectOf(wrapper: *mut c_void) -> *mut JSGlobalObject;
    pub(super) fn Bun__Bindgen__notifyInitialized(
        global: *mut JSGlobalObject,
        cell: *mut c_void,
        extra_memory_size: usize,
    );
    pub(super) fn Bun__Bindgen__setInternalField(
        global: *mut JSGlobalObject,
        cell: *mut c_void,
        offset: u32,
        value: JSValue,
    );
}
