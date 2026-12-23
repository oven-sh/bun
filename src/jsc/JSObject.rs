use core::ffi::c_uint;

use crate::bindgen::{
    Collection, DirectValue, Fillable, Fresh, JsHeap, JsHidden, JsLocal, JsScope, Maybe,
    OrdinaryElements,
};
use crate::{
    BuiltinName, GetterSetter, JSAtomString, JSCell, JSGlobalObject, JSHostFn, JSString, JSValue,
    JsResult,
};
use bun_alloc::{AllocError, WTFStringImplStruct};
use bun_core::ffi::FfiSlice;
use bun_core::{EncodedSlice, String as BunString, WTFString};

unsafe extern "C" {
    // safe: read-only `const unsigned` exported by C++ (link-time constant).
    safe static JSC__JSObject__maxInlineCapacity: c_uint;

    safe fn JSC__JSObject__getIndex(this: JSValue, global_this: &JSGlobalObject, i: u32)
    -> JSValue;
    safe fn Bun__JSObject__getCodePropertyVMInquiry(
        global: &JSGlobalObject,
        obj: &JSObject,
    ) -> JSValue;
    safe fn JSC__JSValue__createEmptyObject(global: &JSGlobalObject, len: usize) -> &JSObject;
    fn JSC__createStructure(
        global: *mut JSGlobalObject,
        owner: *mut JSCell,
        length: u32,
        names: *mut ExternColumnIdentifier,
    ) -> JSValue;
}

bun_opaque::opaque_handle! {
    /// `JSC::JSObject`. A reference keeps the cell alive only from the stack, whatever its lifetime.
    pub struct JSObject;
}

impl JSObject {
    #[inline]
    pub fn max_inline_capacity() -> c_uint {
        JSC__JSObject__maxInlineCapacity
    }

    pub fn to_js(&self) -> JSValue {
        JSValue::from_cell(self)
    }

    /// [`JSValue::fast_get`], which is only for objects.
    #[inline]
    pub fn fast_get(
        &self,
        global: &JSGlobalObject,
        builtin_name: BuiltinName,
    ) -> JsResult<Option<JSValue>> {
        self.to_js().fast_get(global, builtin_name)
    }

    pub fn create_empty(global: &JSGlobalObject, len: usize) -> &JSObject {
        JSC__JSValue__createEmptyObject(global, len)
    }

    /// Marshall a struct instance into a JSObject, copying its properties.
    ///
    /// Each field will be encoded with `jsc::to_js`. Fields whose types have a
    /// `to_js` method will have it called to encode.
    ///
    /// This method is equivalent to `Object.create(...)` + setting properties,
    /// and is only intended for creating POJOs.
    pub fn create<T: PojoFields>(pojo: &T, global: &JSGlobalObject) -> JsResult<JSValue> {
        Self::create_from_struct_with_prototype::<T, false>(pojo, global)
    }

    /// Marshall a struct into a JSObject, copying its properties. Its
    /// `__proto__` will be `null`.
    ///
    /// Each field will be encoded with `jsc::to_js`. Fields whose types have a
    /// `to_js` method will have it called to encode.
    ///
    /// This is roughly equivalent to creating an object with
    /// `Object.create(null)` and adding properties to it.
    pub fn create_null_proto<T: PojoFields>(
        pojo: &T,
        global: &JSGlobalObject,
    ) -> JsResult<JSValue> {
        Self::create_from_struct_with_prototype::<T, true>(pojo, global)
    }

    /// Marshall a struct instance into a JSObject. `pojo` is borrowed.
    ///
    /// Each field will be encoded with `jsc::to_js`. Fields whose types have a
    /// `to_js` method will have it called to encode.
    ///
    /// This method is equivalent to `Object.create(...)` + setting properties,
    /// and is only intended for creating POJOs.
    ///
    /// The object's prototype with either be `null` or `ObjectPrototype`
    /// depending on whether `null_prototype` is set. Prefer using the object
    /// prototype (`null_prototype = false`) unless you have a good reason not
    /// to.
    fn create_from_struct_with_prototype<T: PojoFields, const NULL_PROTOTYPE: bool>(
        pojo: &T,
        global: &JSGlobalObject,
    ) -> JsResult<JSValue> {
        // Rust has no field reflection; `PojoFields` impls are hand-written
        // (see trait docs) and emit an inline
        // `put(b"name", JSValue::from_any(global, &self.name)?)?;` per field.

        let cell = if NULL_PROTOTYPE {
            JSValue::create_empty_object_with_null_prototype(global)
        } else {
            JSValue::create_empty_object(global, T::FIELD_COUNT)
        };
        debug_assert!(cell.is_object());

        // Each `fromAny` result is `put()` immediately before the next field
        // is encoded. The callback shape preserves that ordering and keeps
        // every intermediate JSValue on the stack (never collected into a Vec).
        pojo.put_fields(global, |name, value| {
            cell.put(global, name, value);
            Ok(())
        })?;

        Ok(cell)
    }

    /// # Safety
    /// `owner` must be a cell-tagged `JSValue` (its payload is a live
    /// `JSCell*`) that remains valid for the duration of the call.
    /// `names` must point to `length` initialized `ExternColumnIdentifier`s
    /// valid for the duration of the call; C++ does not retain the pointer.
    pub unsafe fn create_structure(
        global: &JSGlobalObject,
        owner: JSValue,
        length: u32,
        names: *mut ExternColumnIdentifier,
    ) -> JSValue {
        crate::mark_binding!();
        debug_assert!(owner.is_cell());
        // A cell-tagged JSValue's
        // payload IS the JSCell* (NotCellMask bits are zero), so the raw usize
        // is the pointer. SAFETY: caller guarantees `owner.is_cell()`.
        let owner_cell = owner.0 as *mut JSCell;
        // SAFETY: thin FFI shim; `owner_cell` is non-null per caller contract.
        // `global.as_ptr()` yields the raw FFI handle — JSGlobalObject is an
        // opaque JSC cell with interior mutability on the C++ side; Rust holds
        // no `&`-derived view of any field C++ mutates.
        unsafe { JSC__createStructure(global.as_ptr(), owner_cell, length, names) }
    }

    #[track_caller]
    pub fn get_index(this: JSValue, global_this: &JSGlobalObject, i: u32) -> JsResult<JSValue> {
        // we don't use `call_zero_is_throw`, because it would assert that if there is an
        // exception then the JSValue is zero. the function this ends up calling can return
        // undefined with an exception:
        // https://github.com/oven-sh/WebKit/blob/397dafc9721b8f8046f9448abb6dbc14efe096d3/Source/JavaScriptCore/runtime/JSObjectInlines.h#L112
        crate::top_scope!(scope, global_this);
        let value = JSC__JSObject__getIndex(this, global_this, i);
        scope.return_if_exception()?;
        debug_assert!(!value.is_empty());
        Ok(value)
    }

    /// This will not call getters or be observable from JavaScript.
    pub(crate) fn get_code_property_vm_inquiry(&self, global: &JSGlobalObject) -> Option<JSValue> {
        let v = Bun__JSObject__getCodePropertyVMInquiry(global, self);
        if v.is_empty() {
            return None;
        }
        Some(v)
    }
}

bun_opaque::opaque_handle! {
    pub struct RawPropertyNameArray;
}

bun_opaque::owned_handle! {
    pub PropertyNameArray(RawPropertyNameArray) => JSC__PropertyNameArray__deref;
}

impl PropertyNameArray {
    pub fn names(&self) -> &[&WTFStringImplStruct] {
        JSC__PropertyNameArray__names(self).as_slice()
    }

    pub fn identifiers(&self) -> &[Identifier] {
        JSC__PropertyNameArray__identifiers(self).as_slice()
    }
}

/// `JSC::Identifier`
#[repr(transparent)]
#[derive(Clone)]
pub struct Identifier(WTFString);

impl Identifier {
    pub fn new(heap: &JsHeap<'_>, name: EncodedSlice<'_>) -> Self {
        JSC__Identifier__create(heap, &name)
    }

    /// It makes an atom of `name`, unless there is one.
    #[inline]
    pub fn from_wtf(heap: &JsHeap<'_>, name: &WTFStringImplStruct) -> Self {
        Self::from_atom(name).unwrap_or_else(|| JSC__Identifier__fromStringImpl(heap, name))
    }

    #[inline]
    pub(crate) fn from_atom(name: &WTFStringImplStruct) -> Option<Self> {
        name.is_atom().then(|| Self(name.into()))
    }

    /// The same for the same name.
    #[inline]
    pub fn address(&self) -> usize {
        self.0.get().addr()
    }

    /// Whether it names an element.
    #[inline]
    pub fn is_index(&self) -> bool {
        JSC__Identifier__isIndex(self)
    }

    /// `None` for a symbol.
    #[inline]
    pub fn as_string(&self) -> Option<&WTFString> {
        (!self.0.is_symbol()).then_some(&self.0)
    }
}

#[repr(u8)]
#[derive(Clone, Copy)]
pub enum Enumerable {
    No,
    Yes,
}

#[repr(u8)]
#[derive(Clone, Copy)]
pub enum Writable {
    No,
    Yes,
}

#[repr(u8)]
#[derive(Clone, Copy)]
pub enum Inherited {
    Exclude,
    Include,
}

unsafe extern "C" {
    fn JSC__PropertyNameArray__deref(names: *mut RawPropertyNameArray);
    safe fn JSC__PropertyNameArray__names(
        names: &RawPropertyNameArray,
    ) -> FfiSlice<'_, &WTFStringImplStruct>;
    safe fn JSC__PropertyNameArray__identifiers(
        names: &RawPropertyNameArray,
    ) -> FfiSlice<'_, Identifier>;
    safe fn JSC__Identifier__fromStringImpl(
        heap: &JsHeap<'_>,
        name: &WTFStringImplStruct,
    ) -> Identifier;
    safe fn JSC__Identifier__isIndex(name: &Identifier) -> bool;
    safe fn JSC__JSObject__getDirectByIdentifier<'a>(
        object: JsLocal<'a, JSObject>,
        heap: &JsHeap<'a>,
        name: &Identifier,
    ) -> DirectValue<'a>;
    safe fn JSC__JSObject__getFromFresh<'a>(
        object: JsLocal<'a, Fresh<'_, Fillable>>,
        heap: &JsHeap<'a>,
        name: &Identifier,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__putUnderRegisteredSymbol<'a>(
        object: JsLocal<'a, Fresh<'_, Fillable>>,
        heap: &JsHeap<'a>,
        key: &EncodedSlice<'static>,
        value: JsLocal<'a>,
    );
    safe fn JSC__JSGlobalObject__objectPrototype<'a>(heap: &JsHeap<'a>) -> JsLocal<'a, JSObject>;
    safe fn JSC__JSObject__ownKeys(
        object: JsLocal<'_, JSObject>,
        global: &JSGlobalObject,
    ) -> Option<PropertyNameArray>;
    safe fn JSC__JSObject__isOwnEnumerable(
        object: JsLocal<'_, JSObject>,
        global: &JSGlobalObject,
        name: &Identifier,
    ) -> bool;
    safe fn JSC__JSObject__getIfOwnEnumerable<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
        name: &Identifier,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__ownConstructor<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__prototype<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__iteratorProperty<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__putToStringTag(
        object: JsLocal<'_, Fresh<'_, Fillable>>,
        heap: &JsHeap<'_>,
        tag: JsLocal<'_, JSString>,
        writable: Writable,
    );
    safe fn JSC__JSObject__putUnderNewSymbol(
        object: JsLocal<'_, Fresh<'_, Fillable>>,
        heap: &JsHeap<'_>,
        description: &EncodedSlice<'_>,
        value: JsLocal<'_>,
    );
    safe fn JSC__JSObject__putConstructor(
        prototype: JsLocal<'_, JSObject>,
        heap: &JsHeap<'_>,
        name: &EncodedSlice<'_>,
        call: JSHostFn,
    );
    safe fn JSC__JSObject__putHiddenGetter(
        object: JsLocal<'_, JSObject>,
        heap: &JsHeap<'_>,
        name: &EncodedSlice<'_>,
        getter: JSHostFn,
    );
    safe fn JSC__createIteratorResultObject<'a>(
        heap: &JsHeap<'a>,
        value: JsLocal<'a>,
        is_done: bool,
    ) -> JsLocal<'a, JSObject>;
    safe fn JSC__constructArrayPair<'a>(
        heap: &JsHeap<'a>,
        first: JsLocal<'a>,
        second: JsLocal<'a>,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__ownEnumerableNames(
        object: JsLocal<'_, JSObject>,
        global: &JSGlobalObject,
        skips_elements_of_array: bool,
    ) -> Option<PropertyNameArray>;
    safe fn JSC__JSObject__getByBuiltinName<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
        key: BuiltinName,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__getIfExistsByBuiltinName<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
        key: BuiltinName,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__defineOwnByBuiltinName(
        object: JsLocal<'_, JSObject>,
        global: &JSGlobalObject,
        key: BuiltinName,
        value: JsLocal<'_>,
        enumerable: Enumerable,
    );
    safe fn JSC__JSObject__putDirectByBuiltinName(
        object: JsLocal<'_, JSObject>,
        heap: &JsHeap<'_>,
        key: BuiltinName,
        value: JsLocal<'_>,
        enumerable: Enumerable,
    );
    safe fn JSC__JSObject__getOwnDataByBuiltinName<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
        key: BuiltinName,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__getOwnProperty<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
        name: &EncodedSlice<'_>,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__getOwnPropertyByImpl<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
        name: &WTFStringImplStruct,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__getProperty<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
        name: &EncodedSlice<'_>,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__getPropertyByImpl<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
        name: &WTFStringImplStruct,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__getPropertyIfExists<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
        name: &EncodedSlice<'_>,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__getIfExistsNamedBy<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
        name: JsLocal<'a, JSAtomString>,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__getOption<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
        name: &EncodedSlice<'_>,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__getOptionByRegisteredSymbol<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
        name: &EncodedSlice<'_>,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__getDirectData<'a>(
        object: JsLocal<'a, JSObject>,
        heap: &JsHeap<'a>,
        name: JsLocal<'a, JSAtomString>,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__setProperty(
        object: JsLocal<'_, JSObject>,
        global: &JSGlobalObject,
        name: &EncodedSlice<'_>,
        value: JsLocal<'_>,
    ) -> bool;
    safe fn JSC__JSObject__copyEnumerableProperties<'a>(
        object: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
        inherited: Inherited,
    ) -> Maybe<'a, JSObject>;
    safe fn JSC__JSObject__valueOfIteratorResult<'a>(
        result: JsLocal<'a, JSObject>,
        global: &JSGlobalObject,
    ) -> Maybe<'a>;
    safe fn JSC__GetterSetter__callGetter<'a>(
        accessor: JsHidden<'a, GetterSetter>,
        global: &JSGlobalObject,
        this: JsLocal<'a, JSObject>,
    ) -> Maybe<'a>;
    safe fn JSC__JSObject__isOrdinaryData(
        object: JsLocal<'_, JSObject>,
        global: &JSGlobalObject,
    ) -> bool;
    safe fn JSC__JSObject__markAsUncloneable(object: JsLocal<'_, JSObject>, heap: &JsHeap<'_>);
    safe fn JSC__JSObject__markAsUntransferable(object: JsLocal<'_, JSObject>, heap: &JsHeap<'_>);
    safe fn JSC__JSObject__isMarkedAsUncloneable(
        object: JsLocal<'_, JSObject>,
        heap: &JsHeap<'_>,
    ) -> bool;
    safe fn JSC__JSObject__isMarkedAsUntransferable(
        object: JsLocal<'_, JSObject>,
        heap: &JsHeap<'_>,
    ) -> bool;
    safe fn JSC__JSObject__transferMode<'a>(
        object: JsLocal<'a, JSObject>,
        heap: &JsHeap<'a>,
    ) -> JsLocal<'a>;
    safe fn JSC__JSValue__describeAsUncloneable<'a>(
        value: JsLocal<'a>,
        global: &JSGlobalObject,
    ) -> Maybe<'a, JSString>;
    safe fn JSC__JSGlobalObject__transferHooks<'a>(global: &JSGlobalObject) -> Maybe<'a, JSObject>;
    safe fn JSC__JSObject__mayHaveEnumerableNames(collection: JsLocal<'_, Collection>) -> bool;
    safe fn JSC__JSObject__directElement<'a>(
        object: JsLocal<'a, OrdinaryElements>,
        index: u32,
    ) -> DirectValue<'a>;
    safe fn JSC__JSObject__hasElements(object: JsLocal<'_, OrdinaryElements>) -> bool;
    safe fn JSC__JSObject__endOfDenseElements(object: JsLocal<'_, OrdinaryElements>) -> u32;
    safe fn JSC__JSObject__sparseElementCount(object: JsLocal<'_, OrdinaryElements>) -> u32;
    fn JSC__JSObject__copySparseIndices(
        object: JsLocal<'_, OrdinaryElements>,
        only_enumerable: bool,
        indices: *mut u32,
    ) -> u32;
    safe fn JSC__JSObject__putDirectMayBeIndex(
        object: JsLocal<'_, Fresh<'_, Fillable>>,
        heap: &JsHeap<'_>,
        name: &EncodedSlice<'_>,
        value: JsLocal<'_>,
    ) -> bool;
    safe fn JSC__Identifier__create(heap: &JsHeap<'_>, name: &EncodedSlice<'_>) -> Identifier;
    safe fn JSC__JSObject__putDirectByIdentifier(
        object: JsLocal<'_, Fresh<'_, Fillable>>,
        heap: &JsHeap<'_>,
        name: &Identifier,
        value: JsLocal<'_>,
    ) -> bool;
    safe fn JSC__JSObject__putDirectUnderAtom(
        object: JsLocal<'_, Fresh<'_, Fillable>>,
        heap: &JsHeap<'_>,
        name: JsLocal<'_, JSAtomString>,
        value: JsLocal<'_>,
    ) -> bool;
    safe fn JSC__JSObject__putDirectNamedBy(
        object: JsLocal<'_, Fresh<'_, Fillable>>,
        heap: &JsHeap<'_>,
        name: JsLocal<'_, JSString>,
        value: JsLocal<'_>,
    ) -> bool;
}

impl<'a> JsLocal<'a, JSObject> {
    /// `object[key]`
    pub fn get(self, cx: &mut JsScope<'a>, key: BuiltinName) -> JsResult<JsLocal<'a>> {
        let global = cx.global();
        crate::call_null_is_throw(global, || {
            JSC__JSObject__getByBuiltinName(self, global, key).get()
        })
    }

    /// `object[key]`, if `key in object`.
    pub fn get_if_exists(
        self,
        cx: &mut JsScope<'a>,
        key: BuiltinName,
    ) -> JsResult<Option<JsLocal<'a>>> {
        let global = cx.global();
        crate::call_check_slow(global, || {
            JSC__JSObject__getIfExistsByBuiltinName(self, global, key).get()
        })
    }

    /// As [`get`](Self::get), for an ASCII name.
    pub fn get_named(self, cx: &mut JsScope<'a>, name: &'static str) -> JsResult<JsLocal<'a>> {
        let (global, name) = (cx.global(), EncodedSlice::latin1(name.as_bytes()));
        crate::call_null_is_throw(global, || {
            JSC__JSObject__getProperty(self, global, &name).get()
        })
    }

    /// As [`get_if_exists`](Self::get_if_exists), for an ASCII name.
    pub fn get_named_if_exists(
        self,
        cx: &mut JsScope<'a>,
        name: &'static str,
    ) -> JsResult<Option<JsLocal<'a>>> {
        let (global, name) = (cx.global(), EncodedSlice::latin1(name.as_bytes()));
        crate::call_check_slow(global, || {
            JSC__JSObject__getPropertyIfExists(self, global, &name).get()
        })
    }

    /// As [`get_if_exists`](Self::get_if_exists), for any name.
    pub fn get_if_exists_named_by(
        self,
        cx: &mut JsScope<'a>,
        name: JsLocal<'a, JSAtomString>,
    ) -> JsResult<Option<JsLocal<'a>>> {
        let global = cx.global();
        crate::call_check_slow(global, || {
            JSC__JSObject__getIfExistsNamedBy(self, global, name).get()
        })
    }

    /// As [`get_named_if_exists`](Self::get_named_if_exists), but not from `Object.prototype`.
    pub fn get_option(
        self,
        cx: &mut JsScope<'a>,
        name: &'static str,
    ) -> JsResult<Option<JsLocal<'a>>> {
        let (global, name) = (cx.global(), EncodedSlice::latin1(name.as_bytes()));
        crate::call_check_slow(global, || {
            JSC__JSObject__getOption(self, global, &name).get()
        })
    }

    /// As [`get_option`](Self::get_option), for the key `Symbol.for(name)`.
    pub fn get_option_by_symbol_for(
        self,
        cx: &mut JsScope<'a>,
        name: &'static str,
    ) -> JsResult<Option<JsLocal<'a>>> {
        let (global, name) = (cx.global(), EncodedSlice::latin1(name.as_bytes()));
        crate::call_check_slow(global, || {
            JSC__JSObject__getOptionByRegisteredSymbol(self, global, &name).get()
        })
    }

    /// The value of an own data property that its structure lists.
    #[inline]
    pub fn get_direct(
        self,
        heap: &JsHeap<'a>,
        name: JsLocal<'a, JSAtomString>,
    ) -> Option<JsLocal<'a>> {
        JSC__JSObject__getDirectData(self, heap, name).get()
    }

    /// What its structure lists under `name`. It lists no element.
    #[inline]
    pub fn get_direct_by_identifier(self, heap: &JsHeap<'a>, name: &Identifier) -> DirectValue<'a> {
        JSC__JSObject__getDirectByIdentifier(self, heap, name)
    }

    /// As [`get`](Self::get). The characters of an atom are not read.
    pub fn get_by_impl(
        self,
        cx: &mut JsScope<'a>,
        name: &WTFStringImplStruct,
    ) -> JsResult<JsLocal<'a>> {
        let global = cx.global();
        crate::call_null_is_throw(global, || {
            JSC__JSObject__getPropertyByImpl(self, global, name).get()
        })
    }

    /// `object[name] = value` in sloppy mode, for an ASCII name.
    pub fn set_named(
        self,
        cx: &mut JsScope<'a>,
        name: &'static str,
        value: JsLocal<'a>,
    ) -> JsResult<()> {
        let (global, name) = (cx.global(), EncodedSlice::latin1(name.as_bytes()));
        crate::call_false_is_throw(global, || {
            JSC__JSObject__setProperty(self, global, &name, value)
        })
    }

    /// `{ ...object }`
    pub fn copy_enumerable_properties(
        self,
        cx: &mut JsScope<'a>,
        inherited: Inherited,
    ) -> JsResult<Self> {
        let global = cx.global();
        crate::call_null_is_throw(global, || {
            JSC__JSObject__copyEnumerableProperties(self, global, inherited).get()
        })
    }

    /// `value`, unless `done`.
    pub fn value_of_iterator_result(self, cx: &mut JsScope<'a>) -> JsResult<Option<JsLocal<'a>>> {
        let global = cx.global();
        crate::call_check_slow(global, || {
            JSC__JSObject__valueOfIteratorResult(self, global).get()
        })
    }

    /// An own data property, whatever was there. Aborts if it is a WebAssembly GC object.
    pub fn define<T>(
        self,
        heap: &JsHeap<'a>,
        key: BuiltinName,
        value: JsLocal<'a, T>,
        enumerable: Enumerable,
    ) {
        JSC__JSObject__putDirectByBuiltinName(self, heap, key, value.as_value(), enumerable);
    }

    /// As [`define`](Self::define), with `[[DefineOwnProperty]]`: an object that refuses throws, but a proxy ignores a private name.
    pub fn define_or_throw<T>(
        self,
        cx: &mut JsScope<'a>,
        key: BuiltinName,
        value: JsLocal<'a, T>,
        enumerable: Enumerable,
    ) -> JsResult<()> {
        let global = cx.global();
        crate::call_check_slow(global, || {
            JSC__JSObject__defineOwnByBuiltinName(self, global, key, value.as_value(), enumerable)
        })
    }

    /// The value of an own data property.
    pub fn get_own_data(
        self,
        cx: &mut JsScope<'a>,
        key: BuiltinName,
    ) -> JsResult<Option<JsLocal<'a>>> {
        let global = cx.global();
        crate::call_check_slow(global, || {
            JSC__JSObject__getOwnDataByBuiltinName(self, global, key).get()
        })
    }

    /// `object[name]`, if it is an own property.
    pub fn get_own(
        self,
        cx: &mut JsScope<'a>,
        name: EncodedSlice<'_>,
    ) -> JsResult<Option<JsLocal<'a>>> {
        let global = cx.global();
        crate::call_check_slow(global, || {
            JSC__JSObject__getOwnProperty(self, global, &name).get()
        })
    }

    /// As [`get_own`](Self::get_own). The characters of an atom are not read.
    pub fn get_own_by_impl(
        self,
        cx: &mut JsScope<'a>,
        name: &WTFStringImplStruct,
    ) -> JsResult<Option<JsLocal<'a>>> {
        let global = cx.global();
        crate::call_check_slow(global, || {
            JSC__JSObject__getOwnPropertyByImpl(self, global, name).get()
        })
    }

    /// `Object.keys()`, but for the elements of an array.
    pub fn own_enumerable_names(self, cx: &mut JsScope<'a>) -> JsResult<PropertyNameArray> {
        let global = cx.global();
        crate::call_null_is_throw(global, || {
            JSC__JSObject__ownEnumerableNames(self, global, true)
        })
    }

    /// `Object.keys()`
    pub fn keys(self, cx: &mut JsScope<'a>) -> JsResult<PropertyNameArray> {
        let global = cx.global();
        crate::call_null_is_throw(global, || {
            JSC__JSObject__ownEnumerableNames(self, global, false)
        })
    }

    /// `Reflect.ownKeys()`
    pub fn own_keys(self, cx: &mut JsScope<'a>) -> JsResult<PropertyNameArray> {
        let global = cx.global();
        crate::call_null_is_throw(global, || JSC__JSObject__ownKeys(self, global))
    }

    /// `object.propertyIsEnumerable(name)`
    pub fn is_own_enumerable(self, cx: &mut JsScope<'a>, name: &Identifier) -> JsResult<bool> {
        let global = cx.global();
        crate::call_check_slow(global, || {
            JSC__JSObject__isOwnEnumerable(self, global, name)
        })
    }

    /// `object[name]`, if `object.propertyIsEnumerable(name)`.
    pub fn get_if_own_enumerable(
        self,
        cx: &mut JsScope<'a>,
        name: &Identifier,
    ) -> JsResult<Option<JsLocal<'a>>> {
        let global = cx.global();
        crate::call_check_slow(global, || {
            JSC__JSObject__getIfOwnEnumerable(self, global, name).get()
        })
    }

    /// The value of its own property `constructor`. A proxy is asked for the descriptor.
    pub fn own_constructor(self, cx: &mut JsScope<'a>) -> JsResult<Option<JsLocal<'a>>> {
        let global = cx.global();
        crate::call_check_slow(global, || JSC__JSObject__ownConstructor(self, global).get())
    }

    /// `Object.getPrototypeOf()`
    pub fn prototype(self, cx: &mut JsScope<'a>) -> JsResult<Option<Self>> {
        let global = cx.global();
        let prototype =
            crate::call_check_slow(global, || JSC__JSObject__prototype(self, global).get())?;
        Ok(prototype.and_then(JsLocal::downcast))
    }

    /// `object[Symbol.iterator]`, unless that is `undefined` or `null`.
    pub fn iterator_property(self, cx: &mut JsScope<'a>) -> JsResult<Option<JsLocal<'a>>> {
        let global = cx.global();
        crate::call_check_slow(global, || {
            JSC__JSObject__iteratorProperty(self, global).get()
        })
    }

    /// Whether its properties are all there is to it. To find out can give it another class.
    pub fn is_ordinary_data(self, cx: &mut JsScope<'a>) -> bool {
        JSC__JSObject__isOrdinaryData(self, cx.global())
    }

    /// `markAsUncloneable()` of `node:worker_threads`.
    pub fn mark_as_uncloneable(self, heap: &JsHeap<'a>) {
        JSC__JSObject__markAsUncloneable(self, heap);
    }

    #[inline]
    pub fn is_marked_as_uncloneable(self, heap: &JsHeap<'a>) -> bool {
        JSC__JSObject__isMarkedAsUncloneable(self, heap)
    }

    /// `markAsUntransferable()` of `node:worker_threads`.
    pub fn mark_as_untransferable(self, heap: &JsHeap<'a>) {
        JSC__JSObject__markAsUntransferable(self, heap);
    }

    pub fn is_marked_as_untransferable(self, heap: &JsHeap<'a>) -> bool {
        JSC__JSObject__isMarkedAsUntransferable(self, heap)
    }

    /// What `markTransferMode()` of `internal/worker/js_transferable` says of it, or `undefined`: a number, or the
    /// port that it stands for in a `vm` context.
    #[inline]
    pub fn transfer_mode(self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        JSC__JSObject__transferMode(self, heap)
    }
}

impl<'a> JsScope<'a> {
    /// The message of Node for a symbol or an object that no clone takes.
    #[cold]
    pub fn describe_as_uncloneable(
        &mut self,
        value: JsLocal<'a>,
    ) -> JsResult<JsLocal<'a, JSString>> {
        assert!(value.to_js().is_symbol() || value.to_js().is_object());
        let global = self.global();
        crate::call_null_is_throw(global, || {
            JSC__JSValue__describeAsUncloneable(value, global).get()
        })
    }

    /// Loads `internal/worker/transfer_hooks`.
    #[cold]
    pub fn transfer_hooks(&mut self) -> JsResult<JsLocal<'a, JSObject>> {
        let global = self.global();
        crate::call_null_is_throw(global, || JSC__JSGlobalObject__transferHooks(global).get())
    }
}

impl JsLocal<'_, JSAtomString> {
    #[inline]
    pub fn to_identifier(self) -> Identifier {
        Identifier(self.to_atom())
    }
}

impl<'a> JsHeap<'a> {
    /// `Object.prototype`
    #[inline]
    pub fn object_prototype(&self) -> JsLocal<'a, JSObject> {
        JSC__JSGlobalObject__objectPrototype(self)
    }

    /// That of `class name { get a() {} get b() {} }`.
    pub fn create_prototype(
        &self,
        (name, constructor): (&'static str, JSHostFn),
        getters: &[(&'static str, JSHostFn)],
    ) -> JsLocal<'a, JSObject> {
        let (name, prototype) = (
            EncodedSlice::latin1(name.as_bytes()),
            self.create_empty_object(),
        );
        JSC__JSObject__putConstructor(prototype, self, &name, constructor);
        for &(name, getter) in getters {
            let name = EncodedSlice::latin1(name.as_bytes());
            JSC__JSObject__putHiddenGetter(prototype, self, &name, getter);
        }
        prototype
    }

    /// `{ value, done }`. It is done without a value.
    #[inline]
    pub fn create_iterator_result(&self, value: Option<JsLocal<'a>>) -> JsLocal<'a, JSObject> {
        let is_done = value.is_none();
        JSC__createIteratorResultObject(self, value.unwrap_or(JsLocal::UNDEFINED), is_done)
    }

    /// `[first, second]`
    #[inline]
    pub fn create_pair(&self, [first, second]: [JsLocal<'a>; 2]) -> JsResult<JsLocal<'a>> {
        self.empty_is_throw(|| JSC__constructArrayPair(self, first, second))
    }
}

impl<'a> JsHidden<'a, GetterSetter> {
    pub fn call_getter(
        self,
        cx: &mut JsScope<'a>,
        this: JsLocal<'a, JSObject>,
    ) -> JsResult<JsLocal<'a>> {
        let global = cx.global();
        crate::call_null_is_throw(global, || {
            JSC__GetterSetter__callGetter(self, global, this).get()
        })
    }
}

impl JsLocal<'_, Collection> {
    /// False if [`own_enumerable_names`](JsLocal::own_enumerable_names) finds nothing.
    #[inline]
    pub fn may_have_enumerable_names(self) -> bool {
        JSC__JSObject__mayHaveEnumerableNames(self)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum SparseIndices {
    All,
    Enumerable,
}

impl<'a> JsLocal<'a, OrdinaryElements> {
    #[inline]
    pub fn direct_element(self, index: u32) -> DirectValue<'a> {
        JSC__JSObject__directElement(self, index)
    }

    #[inline]
    pub fn has_elements(self) -> bool {
        JSC__JSObject__hasElements(self)
    }

    /// An element from there on is in a hash table.
    pub fn end_of_dense_elements(self) -> u32 {
        JSC__JSObject__endOfDenseElements(self)
    }

    /// How many are in the hash table.
    pub fn sparse_element_count(self) -> u32 {
        JSC__JSObject__sparseElementCount(self)
    }

    /// Of those in the hash table, in no order.
    pub fn append_sparse_indices(
        self,
        which: SparseIndices,
        indices: &mut Vec<u32>,
    ) -> Result<(), AllocError> {
        let count = self.sparse_element_count();
        indices
            .try_reserve(count as usize)
            .map_err(|_| AllocError)?;
        // SAFETY: C++ writes `count` at most, and returns how many.
        unsafe {
            let room = indices.spare_capacity_mut().as_mut_ptr().cast();
            let only_enumerable = which == SparseIndices::Enumerable;
            let written = JSC__JSObject__copySparseIndices(self, only_enumerable, room);
            indices.set_len(indices.len() + written as usize);
        }
        Ok(())
    }
}

impl<'a> JsLocal<'a, Fresh<'_, Fillable>> {
    #[inline]
    pub fn put(
        self,
        heap: &JsHeap<'a>,
        name: EncodedSlice<'_>,
        value: JsLocal<'a>,
    ) -> JsResult<()> {
        heap.false_is_throw(|| JSC__JSObject__putDirectMayBeIndex(self, heap, &name, value))
    }

    #[inline]
    pub fn put_by_identifier(
        self,
        heap: &JsHeap<'a>,
        name: &Identifier,
        value: JsLocal<'a>,
    ) -> JsResult<()> {
        heap.false_is_throw(|| JSC__JSObject__putDirectByIdentifier(self, heap, name, value))
    }

    /// What has been put under `name`.
    #[inline]
    pub fn get_by_identifier(self, heap: &JsHeap<'a>, name: &Identifier) -> Option<JsLocal<'a>> {
        JSC__JSObject__getFromFresh(self, heap, name).get()
    }

    /// `object[Symbol.for(key)] = value`
    pub fn put_under_registered_symbol(
        self,
        heap: &JsHeap<'a>,
        key: &'static str,
        value: JsLocal<'a>,
    ) {
        let key = EncodedSlice::latin1(key.as_bytes());
        JSC__JSObject__putUnderRegisteredSymbol(self, heap, &key, value);
    }

    /// It is not enumerable.
    pub fn put_to_string_tag(self, heap: &JsHeap<'a>, tag: &'static str, writable: Writable) {
        let tag = heap.create_latin1_string(tag.as_bytes());
        JSC__JSObject__putToStringTag(self, heap, tag, writable);
    }

    /// `object[Symbol(description)] = value`
    pub fn put_under_new_symbol(
        self,
        heap: &JsHeap<'a>,
        description: &'static str,
        value: JsLocal<'a>,
    ) {
        let description = EncodedSlice::latin1(description.as_bytes());
        JSC__JSObject__putUnderNewSymbol(self, heap, &description, value);
    }

    #[inline]
    pub fn put_under_atom(
        self,
        heap: &JsHeap<'a>,
        name: JsLocal<'a, JSAtomString>,
        value: JsLocal<'a>,
    ) -> JsResult<()> {
        heap.false_is_throw(|| JSC__JSObject__putDirectUnderAtom(self, heap, name, value))
    }

    /// As [`put`](Self::put). `name` is made an atom once, however many objects have it.
    pub fn put_named_by(
        self,
        heap: &JsHeap<'a>,
        name: JsLocal<'a, JSString>,
        value: JsLocal<'a>,
    ) -> JsResult<()> {
        heap.false_is_throw(|| JSC__JSObject__putDirectNamedBy(self, heap, name, value))
    }
}

bun_opaque::opaque_handle! {
    /// `JSC::JSWrapperObject`: a `Boolean`, `Number`, `String`, `BigInt` or `Symbol` object.
    pub struct JSWrapperObject;
}

unsafe extern "C" {
    safe fn JSC__JSWrapperObject__isInstance(value: JSValue) -> bool;
    safe fn JSC__JSWrapperObject__internalValue<'a>(
        object: JsLocal<'a, JSWrapperObject>,
    ) -> JsLocal<'a>;
}

// SAFETY: C++ asks the class of the cell.
unsafe impl crate::bindgen::JsCellClass for JSWrapperObject {
    #[inline]
    fn is_instance(value: JSValue) -> bool {
        JSC__JSWrapperObject__isInstance(value)
    }
}

impl<'a> JsLocal<'a, JSWrapperObject> {
    #[inline]
    pub fn internal_value(self) -> JsLocal<'a> {
        JSC__JSWrapperObject__internalValue(self)
    }
}

impl<'a> JsLocal<'a> {
    /// `Object(value)`, but it throws for `null` and `undefined`.
    pub fn to_object(self, heap: &JsHeap<'a>) -> JsResult<JsLocal<'a, JSObject>> {
        // SAFETY: it allocates a wrapper or throws.
        unsafe {
            let object = self.to_js().to_object(heap.global())?;
            Ok(JsLocal::from_extern(object.to_js(), heap))
        }
    }
}

/// `ExternColumnIdentifier` in SQLClient.cpp.
#[repr(C, u8)]
pub enum ExternColumnIdentifier {
    Index(u32) = 1,
    Name(BunString) = 2,
}
bun_opaque::assert_ffi_layout!(ExternColumnIdentifier, 32, 8);

/// Compile-time field enumeration for POJO marshalling.
///
/// Rust has no built-in reflection, so types opt in by hand-implementing
/// this trait (no derive macro exists today).
///
/// Implementations must emit a sequence of
/// `put(b"name", JSValue::from_any(global, &self.name)?)?;` calls — one per
/// field, in declaration order — so each encoded JSValue lives only on the
/// stack between `from_any` and `put` (never
/// collected into a `Vec<JSValue>`, which would sit on the Rust heap and be
/// invisible to JSC's conservative stack scan).
pub trait PojoFields {
    const FIELD_COUNT: usize;
    /// Invoke `put(field_name, encoded_value)` once per struct field, encoding
    /// via `JSValue::from_any`. Encoding and `put` must be interleaved per
    /// field (no buffering).
    fn put_fields(
        &self,
        global: &JSGlobalObject,
        put: impl FnMut(&'static [u8], JSValue) -> JsResult<()>,
    ) -> JsResult<()>;
}
