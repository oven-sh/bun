use bun_core::RacyBytes;
use bun_core::ffi::FfiSlice;

use crate::bindgen::{Fresh, JsHeap, JsLocal, Maybe};
use crate::{JSArrayIterator, JSGlobalObject, JSType, JSValue, JsResult};

bun_opaque::opaque_handle! {
    /// Opaque FFI handle for `JSC::JSArray`. Always used behind a reference/pointer.
    pub struct JSArray;
}

unsafe extern "C" {
    safe fn JSArray__constructEmptyArray(global: &JSGlobalObject, len: usize) -> JSValue;
    safe fn JSC__JSArray__isArray(global: &JSGlobalObject, value: JSValue) -> bool;
}

impl JSArray {
    #[track_caller]
    pub fn create_empty(global: &JSGlobalObject, len: usize) -> JsResult<JSValue> {
        crate::from_js_host_call(global, || JSArray__constructEmptyArray(global, len))
    }

    /// `Array.isArray(value)`, which sees through a Proxy.
    pub fn is_array(global: &JSGlobalObject, value: JSValue) -> JsResult<bool> {
        match value.js_type() {
            JSType::ProxyObject => {
                crate::call_check_slow(global, || JSC__JSArray__isArray(global, value))
            }
            js_type => Ok(js_type.is_array()),
        }
    }

    pub(crate) fn iterator<'a>(&self, global: &'a JSGlobalObject) -> JsResult<JSArrayIterator<'a>> {
        JSValue::from_cell(self).array_iterator(global)
    }
}

type New<'h, 'a> = JsLocal<'a, Fresh<'h, JSArray>>;

#[repr(u8)]
#[expect(dead_code, reason = "C++ makes them")]
enum VectorKind {
    Other,
    Int32,
    Double,
    Contiguous,
}

/// The vector of an array.
#[derive(Clone, Copy)]
pub enum Elements<'e> {
    /// In the low half. The high half is the same for all, and not 0. A hole is 0.
    Int32(&'e [u64]),
    /// The bits. A hole is a NaN, which no element is.
    Double(&'e [u64]),
    /// Encoded values. A hole is 0.
    Values(&'e [u64]),
}

impl<'e> Elements<'e> {
    #[inline]
    pub fn bits(self) -> &'e [u64] {
        let (Self::Int32(bits) | Self::Double(bits) | Self::Values(bits)) = self;
        bits
    }

    /// No more than `count`, from `start` on.
    #[inline]
    pub fn part(self, start: u32, count: u32) -> Self {
        let bits = &self.bits()[start as usize..];
        let bits = bits.get(..count as usize).unwrap_or(bits);
        match self {
            Self::Int32(_) => Self::Int32(bits),
            Self::Double(_) => Self::Double(bits),
            Self::Values(_) => Self::Values(bits),
        }
    }
}

#[derive(Clone, Copy)]
pub enum ArrayStorage<'a> {
    Undecided,
    /// What suits an array that starts with such a value.
    For(JsLocal<'a>),
    /// Takes no memory for holes.
    Sparse,
}

unsafe extern "C" {
    safe fn JSC__JSArray__length(array: JsLocal<'_, JSArray>) -> u32;
    safe fn JSC__JSArray__vectorLength(array: JsLocal<'_, JSArray>) -> u32;
    safe fn JSC__JSArray__skipHoles(array: JsLocal<'_, JSArray>, index: u32, end: u32) -> u32;
    safe fn JSC__JSArray__holdsNumbers(array: JsLocal<'_, JSArray>) -> bool;
    safe fn JSC__JSArray__isContiguous(array: JsLocal<'_, JSArray>) -> bool;
    safe fn JSC__JSArray__isIteratedUnobservably(array: JsLocal<'_, JSArray>) -> bool;
    safe fn JSC__JSArray__freeze(array: JsLocal<'_, JSArray>, heap: &JsHeap<'_>) -> bool;
    fn JSC__JSArray__vector(
        array: JsLocal<'_, JSArray>,
        elements: &mut FfiSlice<'_, u64>,
    ) -> VectorKind;
    safe fn JSC__JSArray__tryCopy<'h, 'a>(
        source: JsLocal<'a, JSArray>,
        heap: &'h JsHeap<'a>,
    ) -> Maybe<'a, Fresh<'h, JSArray>>;
    safe fn JSC__JSArray__createWithHoles<'h, 'a>(
        heap: &'h JsHeap<'a>,
        length: u32,
        like_first_element: Maybe<'a>,
        is_sparse: bool,
    ) -> Maybe<'a, Fresh<'h, JSArray>>;
    safe fn JSC__JSArray__tryCreateOfInt32<'h, 'a>(
        heap: &'h JsHeap<'a>,
        numbers: &RacyBytes<'_>,
    ) -> Maybe<'a, Fresh<'h, JSArray>>;
    safe fn JSC__JSArray__tryCreateOfDoubles<'h, 'a>(
        heap: &'h JsHeap<'a>,
        numbers: &RacyBytes<'_>,
    ) -> Maybe<'a, Fresh<'h, JSArray>>;
    safe fn JSC__JSArray__tryCreateOfImmediates<'h, 'a>(
        heap: &'h JsHeap<'a>,
        values: &RacyBytes<'_>,
    ) -> Maybe<'a, Fresh<'h, JSArray>>;
    safe fn JSC__JSArray__tryPutInContiguousVector(
        array: New<'_, '_>,
        heap: &JsHeap<'_>,
        index: u32,
        value: JsLocal<'_>,
    ) -> bool;
    safe fn JSC__JSArray__tryPutInInt32Vector(array: New<'_, '_>, index: u32, value: i32) -> bool;
    safe fn JSC__JSArray__tryPutInDoubleVector(array: New<'_, '_>, index: u32, value: f64) -> bool;
    safe fn JSC__JSArray__lengthenWithHoles(array: New<'_, '_>, heap: &JsHeap<'_>, length: u32);
    safe fn JSC__JSArray__putDirectIndex(
        array: New<'_, '_>,
        heap: &JsHeap<'_>,
        index: u32,
        value: JsLocal<'_>,
    ) -> bool;
}

impl<'a> JsLocal<'a, JSArray> {
    #[inline]
    pub fn length(self) -> u32 {
        JSC__JSArray__length(self)
    }

    /// Whether `for..of` does nothing but read the elements.
    #[inline]
    pub fn is_iterated_unobservably(self) -> bool {
        JSC__JSArray__isIteratedUnobservably(self)
    }

    /// `Object.freeze()`
    pub fn freeze(self, heap: &JsHeap<'a>) -> JsResult<()> {
        heap.false_is_throw(|| JSC__JSArray__freeze(self, heap))
    }

    /// How many elements it has memory for.
    #[inline]
    pub fn vector_length(self) -> u32 {
        JSC__JSArray__vectorLength(self)
    }

    /// There is no element from `index` up to the result, which is at most `end`.
    pub fn skip_holes(self, index: u32, end: u32) -> u32 {
        JSC__JSArray__skipHoles(self, index, end)
    }

    /// And nothing else, by the kind of its vector.
    #[inline]
    pub fn holds_numbers(self) -> bool {
        JSC__JSArray__holdsNumbers(self)
    }

    /// By the kind of its vector, unless it has none that [`with_elements`](Self::with_elements) shows.
    #[inline]
    pub fn can_hold_cells(self) -> bool {
        JSC__JSArray__isContiguous(self)
    }

    /// `f` is `Send` so that it has nothing to change the array with.
    #[inline]
    pub fn with_elements<R>(
        self,
        _: &JsHeap<'a>,
        f: impl FnOnce(Elements<'_>) -> R + Send,
    ) -> Option<R> {
        let mut elements = FfiSlice::new(&[]);
        // SAFETY: they are not read once `f` has returned, and the array is alive until then.
        let result = f(match unsafe { JSC__JSArray__vector(self, &mut elements) } {
            VectorKind::Other => return None,
            VectorKind::Int32 => Elements::Int32(elements.as_slice()),
            VectorKind::Double => Elements::Double(elements.as_slice()),
            VectorKind::Contiguous => Elements::Values(elements.as_slice()),
        });
        self.keep_alive();
        Some(result)
    }

    /// Of the elements. `None` if there is no memory, or if they are not in a plain vector.
    #[inline]
    pub fn try_copy<'h>(self, heap: &'h JsHeap<'a>) -> Option<New<'h, 'a>> {
        JSC__JSArray__tryCopy(self, heap).get()
    }
}

impl<'a> JsHeap<'a> {
    #[inline]
    pub fn create_array_of_holes(
        &self,
        length: u32,
        storage: ArrayStorage<'a>,
    ) -> JsResult<New<'_, 'a>> {
        let like = match storage {
            ArrayStorage::For(value) => Some(value),
            ArrayStorage::Undecided | ArrayStorage::Sparse => None,
        };
        let is_sparse = matches!(storage, ArrayStorage::Sparse);
        self.empty_is_throw(|| JSC__JSArray__createWithHoles(self, length, like.into(), is_sparse))
    }

    /// `None` if there is no memory, or if the arrays of this realm have no such vector.
    #[inline]
    pub fn try_create_int32_array(&self, numbers: RacyBytes<'_>) -> Option<New<'_, 'a>> {
        JSC__JSArray__tryCreateOfInt32(self, &numbers).get()
    }

    /// As [`try_create_int32_array`](Self::try_create_int32_array). A NaN is a hole.
    #[inline]
    pub fn try_create_double_array(&self, numbers: RacyBytes<'_>) -> Option<New<'_, 'a>> {
        JSC__JSArray__tryCreateOfDoubles(self, &numbers).get()
    }

    /// As [`try_create_int32_array`](Self::try_create_int32_array), of [`Elements::Values`]. What would be a cell becomes `undefined`.
    #[inline]
    pub fn try_create_array_of_immediates(&self, values: RacyBytes<'_>) -> Option<New<'_, 'a>> {
        JSC__JSArray__tryCreateOfImmediates(self, &values).get()
    }
}

impl<'a> New<'_, 'a> {
    /// Aborts if `index` is `u32::MAX`, which is no array index.
    #[inline]
    pub fn put_element(self, heap: &JsHeap<'a>, index: u32, value: JsLocal<'a>) -> JsResult<()> {
        if JSC__JSArray__tryPutInContiguousVector(self, heap, index, value) {
            return Ok(());
        }
        self.put_in_other_storage(heap, index, value)
    }

    fn put_in_other_storage(
        self,
        heap: &JsHeap<'a>,
        index: u32,
        value: JsLocal<'a>,
    ) -> JsResult<()> {
        let raw = value.to_js();
        if (raw.get_int32()).is_some_and(|it| self.try_put_int32(index, it))
            || (raw.get_double()).is_some_and(|it| self.try_put_double(index, it))
        {
            return Ok(());
        }
        heap.false_is_throw(|| JSC__JSArray__putDirectIndex(self, heap, index, value))
    }

    /// They take no memory. A longer array stays as it is.
    pub fn lengthen_with_holes(self, heap: &JsHeap<'a>, length: u32) {
        JSC__JSArray__lengthenWithHoles(self, heap, length)
    }

    /// False unless it has a vector for numbers, and `index` is below its length.
    #[inline]
    pub fn try_put_int32(self, index: u32, value: i32) -> bool {
        JSC__JSArray__tryPutInInt32Vector(self, index, value)
            || JSC__JSArray__tryPutInDoubleVector(self, index, value.into())
    }

    /// As [`try_put_int32`](Self::try_put_int32), if that vector suits `value`.
    #[inline]
    pub fn try_put_double(self, index: u32, value: f64) -> bool {
        JSC__JSArray__tryPutInDoubleVector(self, index, value)
            || (f64::from(value as i32).to_bits() == value.to_bits()
                && JSC__JSArray__tryPutInInt32Vector(self, index, value as i32))
    }
}
