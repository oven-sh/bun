use bun_core::ffi::FfiSlice;

use crate::bindgen::{Fresh, JsHeap, JsLocal, Maybe};
use crate::{JSGlobalObject, JSValue, JsResult, MarkedValues};

bun_opaque::opaque_handle! {
    /// Opaque type for working with JavaScript `Map` objects.
    /// A reference keeps the cell alive only from the stack, whatever its lifetime.
    pub struct JSMap;
}

// `JSMap` and `JSGlobalObject` are opaque ZST FFI handles (Nomicon pattern);
// `&JSMap` / `&JSGlobalObject` cover zero Rust-visible bytes, so passing them
// to C++ that mutates the underlying GC cell does not violate Rust aliasing.
unsafe extern "C" {
    safe fn JSC__JSMap__create(global: &JSGlobalObject) -> JSValue;
}

impl JSMap {
    pub fn create(global: &JSGlobalObject) -> JSValue {
        // `create` is `nothrow` in the codegen (raw `extern fn`, no error wrapper).
        JSC__JSMap__create(global)
    }

    #[track_caller]
    pub fn set(&self, global: &JSGlobalObject, key: JSValue, value: JSValue) -> JsResult<()> {
        crate::cpp::JSC__JSMap__set(self, global, key, value)
    }

    /// Retrieve a value from this JS Map object.
    ///
    /// Note this shares semantics with the JS `Map.prototype.get` method, and
    /// will return `JSValue::UNDEFINED` if a value is not found.
    #[track_caller]
    pub fn get(&self, global: &JSGlobalObject, key: JSValue) -> JsResult<JSValue> {
        crate::cpp::JSC__JSMap__get(self, global, key)
    }

    /// Attempt to remove a key from this JS Map object.
    #[track_caller]
    pub fn remove(&self, global: &JSGlobalObject, key: JSValue) -> JsResult<bool> {
        crate::cpp::JSC__JSMap__remove(self, global, key)
    }

    /// Clear all entries from this JS Map object.
    #[track_caller]
    pub fn clear(&self, global: &JSGlobalObject) -> JsResult<()> {
        crate::cpp::JSC__JSMap__clear(self, global)
    }

    /// Retrieve the number of entries in this JS Map object.
    pub fn size(&self) -> u32 {
        crate::cpp::JSC__JSMap__size(self)
    }

    /// Attempt to convert a `JSValue` to a `JSMap`.
    ///
    /// Returns `None` if the value is not a Map.
    pub fn from_js(value: &JSValue) -> Option<&JSMap> {
        value.as_map()
    }
}

bun_opaque::opaque_handle! {
    pub struct JSSet;
    /// A `JSC::JSMapIterator` or a `JSC::JSSetIterator`.
    pub struct JSMapOrSetIterator;
}

type Entries<'a> = JsLocal<'a, JSMapOrSetIterator>;

/// The key and, of a `Map`, the value.
pub type Entry<'a> = (JsLocal<'a>, Option<JsLocal<'a>>);

#[repr(C)]
struct RawUpcoming<'a> {
    first: *const JsLocal<'a>,
    first_entry: u32,
    count: u32,
    stride: u32,
    has_values: bool,
    deleted: JSValue,
    storage: JSValue,
}

unsafe extern "C" {
    safe fn JSC__JSSet__create<'h, 'a>(heap: &'h JsHeap<'a>) -> JsLocal<'a, Fresh<'h, JSSet>>;
    fn JSC__JSMap__addAll(
        map: JsLocal<'_, Fresh<'_, JSMap>>,
        heap: &JsHeap<'_>,
        keys_and_values: &FfiSlice<'_, JSValue>,
    ) -> bool;
    fn JSC__JSSet__addAll(
        set: JsLocal<'_, Fresh<'_, JSSet>>,
        heap: &JsHeap<'_>,
        keys: &FfiSlice<'_, JSValue>,
    ) -> bool;
    safe fn JSC__JSMap__tryCopy<'h, 'a>(
        map: JsLocal<'a, JSMap>,
        heap: &'h JsHeap<'a>,
    ) -> Maybe<'a, Fresh<'h, JSMap>>;
    safe fn JSC__JSSet__tryCopy<'h, 'a>(
        set: JsLocal<'a, JSSet>,
        heap: &'h JsHeap<'a>,
    ) -> Maybe<'a, Fresh<'h, JSSet>>;
    safe fn JSC__JSMap__entries<'a>(map: JsLocal<'a, JSMap>, heap: &JsHeap<'a>) -> Entries<'a>;
    safe fn JSC__JSMap__keys<'a>(map: JsLocal<'a, JSMap>, heap: &JsHeap<'a>) -> Entries<'a>;
    safe fn JSC__JSMap__values<'a>(map: JsLocal<'a, JSMap>, heap: &JsHeap<'a>) -> Entries<'a>;
    safe fn JSC__JSSet__keys<'a>(set: JsLocal<'a, JSSet>, heap: &JsHeap<'a>) -> Entries<'a>;
    safe fn JSC__JSMapOrSetIterator__next<'a>(
        entries: Entries<'a>,
        heap: &JsHeap<'a>,
        value: &mut Maybe<'a>,
    ) -> Maybe<'a>;
    safe fn JSC__JSMapOrSetIterator__upcoming<'a>(
        entries: Entries<'a>,
        heap: &JsHeap<'a>,
        upcoming: &mut RawUpcoming<'a>,
    );
    fn JSC__JSMapOrSetIterator__moveTo(
        entries: Entries<'_>,
        heap: &JsHeap<'_>,
        storage: JSValue,
        entry: u32,
    );
}

impl<'a> JsHeap<'a> {
    #[inline]
    pub fn create_map(&self) -> JsLocal<'a, Fresh<'_, JSMap>> {
        // SAFETY: it allocates a `Map`.
        unsafe { JsLocal::from_extern(JSMap::create(self.global()), self) }
    }

    #[inline]
    pub fn create_set(&self) -> JsLocal<'a, Fresh<'_, JSSet>> {
        JSC__JSSet__create(self)
    }
}

impl<'a> JsLocal<'a, Fresh<'_, JSMap>> {
    /// Takes the keys and values from `start` on.
    pub fn add_all(
        self,
        heap: &JsHeap<'a>,
        values: MarkedValues<'_, 'a>,
        start: usize,
    ) -> JsResult<()> {
        // SAFETY: the collector knows of them, and C++ adds nothing to the list.
        heap.false_is_throw(|| unsafe {
            values.take(start, 0, |it| JSC__JSMap__addAll(self, heap, it))
        })
    }
}

impl<'a> JsLocal<'a, Fresh<'_, JSSet>> {
    /// Takes the keys from `start` on.
    pub fn add_all(
        self,
        heap: &JsHeap<'a>,
        values: MarkedValues<'_, 'a>,
        start: usize,
    ) -> JsResult<()> {
        // SAFETY: as for a `Map`.
        heap.false_is_throw(|| unsafe {
            values.take(start, 0, |it| JSC__JSSet__addAll(self, heap, it))
        })
    }
}

impl<'a> JsLocal<'a, JSMap> {
    /// `None` if a key or a value is an object, or if there is no quick way.
    #[inline]
    pub fn try_copy<'h>(self, heap: &'h JsHeap<'a>) -> Option<JsLocal<'a, Fresh<'h, JSMap>>> {
        JSC__JSMap__tryCopy(self, heap).get()
    }

    #[inline]
    pub fn entries(self, heap: &JsHeap<'a>) -> Entries<'a> {
        JSC__JSMap__entries(self, heap)
    }

    pub fn keys(self, heap: &JsHeap<'a>) -> Entries<'a> {
        JSC__JSMap__keys(self, heap)
    }

    pub fn values(self, heap: &JsHeap<'a>) -> Entries<'a> {
        JSC__JSMap__values(self, heap)
    }

    fn with_cell<R>(self, heap: &JsHeap<'a>, f: impl FnOnce(&JSMap, &JSGlobalObject) -> R) -> R {
        // SAFETY: to hash and to compare keys runs no JavaScript.
        f(self.to_js().as_map().expect("a Map"), unsafe {
            heap.global()
        })
    }

    pub fn get(self, heap: &JsHeap<'a>, key: JsLocal<'a>) -> JsResult<JsLocal<'a>> {
        let value = self.with_cell(heap, |map, global| map.get(global, key.to_js()))?;
        Ok(JsLocal::new(heap, value))
    }

    pub fn set(self, heap: &JsHeap<'a>, key: JsLocal<'a>, value: JsLocal<'a>) -> JsResult<()> {
        self.with_cell(heap, |map, global| {
            map.set(global, key.to_js(), value.to_js())
        })
    }

    pub fn remove(self, heap: &JsHeap<'a>, key: JsLocal<'a>) -> JsResult<bool> {
        self.with_cell(heap, |map, global| map.remove(global, key.to_js()))
    }
}

impl<'a> JsLocal<'a, JSSet> {
    /// As for a `Map`.
    #[inline]
    pub fn try_copy<'h>(self, heap: &'h JsHeap<'a>) -> Option<JsLocal<'a, Fresh<'h, JSSet>>> {
        JSC__JSSet__tryCopy(self, heap).get()
    }

    #[inline]
    pub fn keys(self, heap: &JsHeap<'a>) -> Entries<'a> {
        JSC__JSSet__keys(self, heap)
    }
}

impl<'a> Entries<'a> {
    #[inline]
    pub fn next(self, heap: &JsHeap<'a>) -> Option<Entry<'a>> {
        let mut value = Maybe::EMPTY;
        let key = JSC__JSMapOrSetIterator__next(self, heap, &mut value).get()?;
        Some((key, value.get()))
    }

    #[inline]
    pub fn upcoming<'h>(self, heap: &'h JsHeap<'a>) -> Upcoming<'h, 'a> {
        let mut raw = RawUpcoming {
            first: core::ptr::null(),
            first_entry: 0,
            count: 0,
            stride: 0,
            has_values: false,
            deleted: JSValue::ZERO,
            storage: JSValue::ZERO,
        };
        JSC__JSMapOrSetIterator__upcoming(self, heap, &mut raw);
        Upcoming {
            heap,
            entries: self,
            raw,
            taken: 0,
        }
    }
}

/// What `next` would return, for as long as that is quick to find. It goes on from there afterwards.
pub struct Upcoming<'h, 'a> {
    heap: &'h JsHeap<'a>,
    entries: Entries<'a>,
    raw: RawUpcoming<'a>,
    taken: u32,
}

impl<'a> Iterator for Upcoming<'_, 'a> {
    type Item = Entry<'a>;

    #[inline]
    fn next(&mut self) -> Option<Entry<'a>> {
        while self.taken < self.raw.count {
            let entry =
                (self.raw.first).wrapping_add(self.taken as usize * self.raw.stride as usize);
            self.taken += 1;
            // SAFETY: `storage` has `count` entries from `first` on, and `drop` keeps it alive. One that is not deleted has JS values.
            unsafe {
                if *entry.cast::<JSValue>() != self.raw.deleted {
                    return Some((*entry, self.raw.has_values.then(|| *entry.add(1))));
                }
            }
        }
        None
    }
}

impl Drop for Upcoming<'_, '_> {
    #[inline]
    fn drop(&mut self) {
        let next = self.raw.first_entry + self.taken;
        // SAFETY: it has taken no more than `count`.
        unsafe { JSC__JSMapOrSetIterator__moveTo(self.entries, self.heap, self.raw.storage, next) };
    }
}
