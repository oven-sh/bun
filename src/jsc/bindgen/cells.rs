//! What a [`JsLocal`] is known to be, and the handles of what is no JS value.

use core::ffi::c_void;
use core::marker::PhantomData;
use core::ptr::NonNull;

use super::{BufferSource, InvariantLifetime, JsHeap, JsLocal, JsWrapper, NotSend, RegExpObject};
use crate::virtual_machine::VirtualMachine;
use crate::{
    ErrorInstance, GetterSetter, JSArray, JSArrayBuffer, JSArrayBufferView, JSAtomString, JSBigInt,
    JSCompiledObject, JSFinalObject, JSMap, JSMapOrSetIterator, JSObject, JSSet, JSString, JSType,
    JSValue, JSWebAssemblyModule, JSWrapperObject, JsResult, Strong,
};

/// A class of cells that are JS values.
///
/// # Safety
/// What `is_instance` is true of is a `Self`.
pub unsafe trait JsCellClass {
    fn is_instance(value: JSValue) -> bool;
}

/// # Safety
/// Every `Self` is a `Base`.
pub unsafe trait Inherits<Base> {}

macro_rules! classes_told_by_type {
    ($($class:ty => |$kind:ident| $test:expr,)+) => {$(
        // SAFETY: as `dynamicDowncast` (JSCast.h) and `isErrorInstance()`. The type of what is no cell is `JSType::Cell`.
        unsafe impl JsCellClass for $class {
            #[inline]
            fn is_instance(value: JSValue) -> bool {
                let $kind = value.js_type();
                $test
            }
        }
    )+};
}

classes_told_by_type! {
    JSString => |it| it == JSType::String,
    JSBigInt => |it| it == JSType::HeapBigInt,
    JSObject => |it| it.is_object(),
    JSFinalObject => |it| it == JSType::FinalObject,
    JSCompiledObject => |it| it == JSType::CompiledObject,
    JSArray => |it| it.is_array(),
    JSMap => |it| it == JSType::Map,
    JSSet => |it| it == JSType::Set,
    JSArrayBuffer => |it| it == JSType::ArrayBuffer,
    JSArrayBufferView => |it| (JSType::MIN_TYPED_ARRAY.0..=JSType::MAX_TYPED_ARRAY.0).contains(&it.0),
    RegExpObject => |it| it == JSType::RegExpObject,
    ErrorInstance => |it| it == JSType::ErrorInstance,
    JSWebAssemblyModule => |it| it == JSType::WebAssemblyModule,
}

macro_rules! inherits {
    ($($base:ty: $($class:ty),+;)+) => {$($(
        // SAFETY: as the engine declares its classes.
        unsafe impl Inherits<$base> for $class {}
    )+)+};
}

inherits! {
    JSObject: JSFinalObject, JSArray, JSMap, JSSet, JSArrayBuffer, JSArrayBufferView, RegExpObject,
        JSCompiledObject, ErrorInstance, JSWrapperObject, JSMapOrSetIterator, super::Callable;
    JSString: JSAtomString;
    BufferSource: JSArrayBuffer, JSArrayBufferView;
    OrdinaryElements: JSFinalObject, JSArray;
    Collection: JSArray, JSMap, JSSet;
    Fillable: JSFinalObject, JSArray, JSMap, JSSet;
}

/// Marks a final object or an array: its elements are in its butterfly.
pub enum OrdinaryElements {}

/// Marks an array, a `Map` or a `Set`.
pub enum Collection {}

/// Marks a final object, an array, a `Map` or a `Set`: what is filled after it has been created.
pub enum Fillable {}

impl<'a, T> JsLocal<'a, T> {
    #[inline]
    pub fn downcast<U: JsCellClass>(self) -> Option<JsLocal<'a, U>> {
        U::is_instance(self.0).then(|| JsLocal::from_raw(self.0))
    }

    #[inline]
    pub fn upcast<U>(self) -> JsLocal<'a, U>
    where
        T: Inherits<U>,
    {
        JsLocal::from_raw(self.0)
    }

    /// A root.
    #[inline]
    pub fn to_strong(self, heap: &JsHeap<'a>) -> Strong {
        Strong::create(self.0, heap.global_object())
    }

    /// What tells one cell from another while both are alive.
    #[inline]
    pub fn address(self) -> usize {
        self.0.encoded()
    }
}

impl<'a> JsLocal<'a> {
    #[inline]
    pub fn boolean(value: bool) -> Self {
        Self::from_raw(JSValue::js_boolean(value))
    }

    #[inline]
    pub fn int32(value: i32) -> Self {
        Self::from_raw(JSValue::js_number_from_int32(value))
    }

    #[inline]
    pub fn as_int32(self) -> Option<i32> {
        self.0.is_int32().then(|| self.0.as_int32())
    }

    #[inline]
    pub fn is_false(self) -> bool {
        self.0 == JSValue::FALSE
    }

    /// Of any bits. There is only one NaN.
    #[inline]
    pub fn number(value: f64) -> Self {
        Self::from_raw(JSValue::js_number(JSValue::purify_nan(value)))
    }
}

// ───────────────────────────── new objects ─────────────────────────────

/// Marks an object that no script has seen, or can see while `'h` borrows the heap.
pub struct Fresh<'h, T>(PhantomData<(&'h (), T)>);

// SAFETY: it is the same object.
unsafe impl<'h, T: Inherits<Fillable>> Inherits<Fresh<'h, Fillable>> for Fresh<'h, T> {}
// SAFETY: as above.
unsafe impl<'h, T> Inherits<FreshIfFillable<'h>> for Fresh<'h, T> {}

/// Marks a value that is [`Fresh`] if it is [`Fillable`], or a view without a buffer.
pub struct FreshIfFillable<'h>(PhantomData<&'h ()>);

impl<'a, T> JsLocal<'a, Fresh<'_, T>> {
    /// To read it.
    #[inline]
    pub fn as_seen(self) -> JsLocal<'a, T> {
        JsLocal::from_raw(self.0)
    }
}

impl<'a, 'h> JsLocal<'a, FreshIfFillable<'h>> {
    /// Panics if `value` is either.
    #[inline]
    pub fn not_fillable<T>(value: JsLocal<'a, T>) -> Self {
        let (this, view) = (
            Self::from_raw(value.0),
            value.downcast::<JSArrayBufferView>(),
        );
        assert!(this.fillable().is_none() && view.is_none_or(JsLocal::has_buffer));
        this
    }

    #[inline]
    pub fn fillable(self) -> Option<JsLocal<'a, Fresh<'h, Fillable>>> {
        matches!(
            self.0.js_type(),
            JSType::FinalObject | JSType::Array | JSType::DerivedArray | JSType::Map | JSType::Set
        )
        .then(|| JsLocal::from_raw(self.0))
    }

    #[inline]
    pub fn fresh<U: JsCellClass + Inherits<Fillable>>(self) -> Option<JsLocal<'a, Fresh<'h, U>>> {
        U::is_instance(self.0).then(|| JsLocal::from_raw(self.0))
    }
}

// ───────────────────────────── other handles ─────────────────────────────

/// A cell of class `T`, held by a host call. It is no JS value.
#[repr(transparent)]
pub struct JsHidden<'a, T>(JSValue, InvariantLifetime<'a>, PhantomData<*const T>);
impl<T> Clone for JsHidden<'_, T> {
    #[inline]
    fn clone(&self) -> Self {
        *self
    }
}
impl<T> Copy for JsHidden<'_, T> {}

impl<T> JsHidden<'_, T> {
    /// The collector sees the cell up to here.
    #[inline]
    pub fn keep_alive(self) {
        drop(crate::EnsureStillAlive(self.0));
    }
}

bun_opaque::opaque_handle! {
    struct WeakImpl;
}

#[repr(transparent)]
struct OwnedWeakImpl(NonNull<WeakImpl>);

impl OwnedWeakImpl {
    /// Empty once the cell is dead.
    #[inline]
    fn get(&self, _: &JsHeap<'_>) -> JSValue {
        // SAFETY: it has stayed on the thread of its heap, which is there. A thread has one heap in its life.
        unsafe { JSC__WeakImpl__get(self.0) }
    }
}

impl Drop for OwnedWeakImpl {
    fn drop(&mut self) {
        // The heap frees what is left when it goes.
        if VirtualMachine::get_or_null().is_some_and(|vm| !vm.is_shutting_down()) {
            // SAFETY: the heap is there, and this is the only owner.
            unsafe { JSC__WeakImpl__deallocate(self.0) };
        }
    }
}

/// A global object that outlives its call, and is not kept alive.
pub struct WeakRealm(OwnedWeakImpl);

impl JsHeap<'_> {
    pub fn downgrade_realm(&self) -> WeakRealm {
        // SAFETY: it is a cell, and alive.
        WeakRealm(unsafe { JSC__WeakImpl__allocate(self.global_object().to_js_value()) })
    }
}

impl WeakRealm {
    #[inline]
    pub fn realm<'h, 'a>(&self, heap: &'h JsHeap<'a>) -> Option<&'h JsHeap<'a>> {
        // SAFETY: a `JsHeap` is a global object, and this one is alive.
        unsafe { (self.0.get(heap).encoded() as *const JsHeap<'a>).as_ref() }
    }
}

/// As [`WeakRealm`], of a [`JsWrapper`].
pub struct WeakWrapper<T>(OwnedWeakImpl, PhantomData<*const T>);

impl<T> JsWrapper<'_, T> {
    pub fn downgrade(self) -> WeakWrapper<T> {
        // SAFETY: it is a cell, and alive.
        let weak = unsafe { JSC__WeakImpl__allocate(self.to_js()) };
        WeakWrapper(weak, PhantomData)
    }
}

impl<T> WeakWrapper<T> {
    pub fn get<'a>(&self, heap: &JsHeap<'a>) -> Option<JsWrapper<'a, T>> {
        let cell = NonNull::new(self.0.get(heap).encoded() as *mut c_void)?;
        Some(JsWrapper(cell, PhantomData, PhantomData))
    }
}

/// As [`WeakRealm`], of any object.
pub struct WeakObject(OwnedWeakImpl);

impl JsLocal<'_, JSObject> {
    pub fn downgrade(self) -> WeakObject {
        // SAFETY: it is a cell, and alive.
        WeakObject(unsafe { JSC__WeakImpl__allocate(self.0) })
    }
}

impl WeakObject {
    pub fn get<'a>(&self, heap: &JsHeap<'a>) -> Option<JsLocal<'a, JSObject>> {
        let object = self.0.get(heap);
        (!object.is_empty()).then(|| JsLocal::from_raw(object))
    }
}

/// As [`WeakRealm`], of any value. What is no cell does not go away.
pub struct WeakValue(CellOrNot);

enum CellOrNot {
    Cell(OwnedWeakImpl),
    Not(JSValue),
}

impl WeakValue {
    pub const UNDEFINED: Self = Self(CellOrNot::Not(JSValue::UNDEFINED));

    pub fn new(value: JsLocal<'_>) -> Self {
        Self(if value.0.is_cell() {
            // SAFETY: it is a cell, and alive.
            CellOrNot::Cell(unsafe { JSC__WeakImpl__allocate(value.0) })
        } else {
            CellOrNot::Not(value.0)
        })
    }

    pub fn get<'a>(&self, heap: &JsHeap<'a>) -> Option<JsLocal<'a>> {
        let value = match &self.0 {
            CellOrNot::Cell(weak) => weak.get(heap),
            CellOrNot::Not(value) => *value,
        };
        (!value.is_empty()).then(|| JsLocal::from_raw(value))
    }
}

impl<'a> JsHeap<'a> {
    /// An object for native code to keep in place of `value`. It keeps `value` alive only while `owner` is alive.
    pub fn create_ephemeron(
        &self,
        owner: JsLocal<'a, JSObject>,
        value: JsLocal<'a, JSObject>,
    ) -> JsLocal<'a, JSObject> {
        JSC__JSWeakMap__createEphemeron(self, owner, value)
    }

    /// `None` once the value has been collected.
    pub fn value_of_ephemeron(
        &self,
        ephemeron: JsLocal<'a, JSObject>,
    ) -> Option<JsLocal<'a, JSObject>> {
        JSC__JSWeakMap__valueOfEphemeron(ephemeron).get()
    }
}

/// A `JSC::JSCellButterfly`: a fixed number of slots, each for a `T`.
pub struct Slots<T>(PhantomData<fn(T) -> T>);

impl<'a> JsHeap<'a> {
    /// They are empty. `None` if there is no memory.
    pub fn try_create_slots<T: 'static>(&self, count: u32) -> Option<JsHidden<'a, Slots<T>>> {
        let slots = JSC__JSCellButterfly__tryCreate(self, count);
        (!slots.is_empty()).then_some(JsHidden(slots, PhantomData, PhantomData))
    }
}

impl<'a, T> JsHidden<'a, Slots<T>> {
    #[inline]
    pub fn count(self) -> u32 {
        // SAFETY: only `try_create_slots` makes one.
        unsafe { JSC__JSCellButterfly__length(self.0) }
    }

    #[inline]
    pub fn get(self, index: u32) -> Option<JsLocal<'a, T>> {
        // SAFETY: as in `count`.
        let value = unsafe { JSC__JSCellButterfly__get(self.0, index) };
        (!value.is_empty()).then(|| JsLocal::from_raw(value))
    }

    /// Aborts if there is no such slot.
    #[inline]
    pub fn set(self, heap: &JsHeap<'a>, index: u32, value: JsLocal<'a, T>) {
        // SAFETY: as in `count`.
        unsafe { JSC__JSCellButterfly__set(self.0, heap, index, value.0) };
    }
}

/// As [`Slots`], for cells that are no JS values.
pub struct HiddenSlots<T>(PhantomData<fn(T) -> T>);

impl<'a> JsHeap<'a> {
    pub fn try_create_hidden_slots<T: 'static>(
        &self,
        count: u32,
    ) -> Option<JsHidden<'a, HiddenSlots<T>>> {
        let slots = self.try_create_slots::<T>(count)?;
        Some(JsHidden(slots.0, PhantomData, PhantomData))
    }
}

impl<'a, T> JsHidden<'a, HiddenSlots<T>> {
    #[inline]
    pub fn get(self, index: u32) -> Option<JsHidden<'a, T>> {
        // SAFETY: only `try_create_hidden_slots` makes one.
        let cell = unsafe { JSC__JSCellButterfly__get(self.0, index) };
        (!cell.is_empty()).then_some(JsHidden(cell, PhantomData, PhantomData))
    }

    /// Aborts if there is no such slot.
    pub fn set(self, heap: &JsHeap<'a>, index: u32, cell: JsHidden<'a, T>) {
        // SAFETY: as in `get`.
        unsafe { JSC__JSCellButterfly__set(self.0, heap, index, cell.0) };
    }
}

unsafe extern "C" {
    fn JSC__WeakImpl__allocate(cell: JSValue) -> OwnedWeakImpl;
    fn JSC__WeakImpl__get(weak: NonNull<WeakImpl>) -> JSValue;
    fn JSC__WeakImpl__deallocate(weak: NonNull<WeakImpl>);
    safe fn JSC__JSWeakMap__createEphemeron<'a>(
        heap: &JsHeap<'a>,
        owner: JsLocal<'a, JSObject>,
        value: JsLocal<'a, JSObject>,
    ) -> JsLocal<'a, JSObject>;
    safe fn JSC__JSWeakMap__valueOfEphemeron<'a>(
        ephemeron: JsLocal<'a, JSObject>,
    ) -> OrEmpty<JsLocal<'a, JSObject>>;
    safe fn JSC__JSCellButterfly__tryCreate(heap: &JsHeap<'_>, count: u32) -> JSValue;
    fn JSC__JSCellButterfly__length(slots: JSValue) -> u32;
    fn JSC__JSCellButterfly__get(slots: JSValue, index: u32) -> JSValue;
    fn JSC__JSCellButterfly__set(slots: JSValue, heap: &JsHeap<'_>, index: u32, value: JSValue);
}

/// What an object stores for a property: its value, a cell that stands for its accessors, or nothing.
#[repr(transparent)]
#[derive(Clone, Copy)]
pub struct DirectValue<'a>(JSValue, InvariantLifetime<'a>, NotSend);

impl<'a, T> From<JsLocal<'a, T>> for DirectValue<'a> {
    #[inline]
    fn from(value: JsLocal<'a, T>) -> Self {
        Self(value.0, PhantomData, PhantomData)
    }
}

impl<'a> DirectValue<'a> {
    #[inline]
    pub fn is_empty(self) -> bool {
        self.0.is_empty()
    }

    #[inline]
    pub fn js_type(self) -> JSType {
        self.0.js_type()
    }

    /// A number, a boolean, `null` or `undefined`.
    #[inline]
    pub fn immediate(self) -> Option<JsLocal<'a>> {
        (!self.0.is_empty() && !self.0.is_cell()).then(|| JsLocal::from_raw(self.0))
    }

    #[inline]
    pub fn downcast<U: JsCellClass>(self) -> Option<JsLocal<'a, U>> {
        U::is_instance(self.0).then(|| JsLocal::from_raw(self.0))
    }

    #[inline]
    pub fn symbol(self) -> Option<JsLocal<'a>> {
        (!self.is_empty() && self.0.is_symbol()).then(|| JsLocal::from_raw(self.0))
    }

    #[inline]
    pub fn accessor(self) -> Option<JsHidden<'a, GetterSetter>> {
        (self.0.js_type() == JSType::GetterSetter).then_some(JsHidden(
            self.0,
            PhantomData,
            PhantomData,
        ))
    }
}

/// # Safety
/// It is a transparent [`JSValue`].
pub unsafe trait JsHandle: Copy {
    /// # Safety
    /// JavaScript does not get the result, unless it is a JS value.
    #[inline]
    unsafe fn into_raw(self) -> JSValue {
        // SAFETY: the contract of the trait.
        unsafe { core::mem::transmute_copy(&self) }
    }

    /// # Safety
    /// `raw` is what `into_raw` made of a `Self`, and something holds it for the call.
    #[inline]
    unsafe fn from_raw(raw: JSValue) -> Self {
        // SAFETY: as above.
        unsafe { core::mem::transmute_copy(&raw) }
    }
}

// SAFETY: `repr(transparent)`.
unsafe impl<T> JsHandle for JsLocal<'_, T> {}
// SAFETY: as above.
unsafe impl<T> JsHandle for JsHidden<'_, T> {}
// SAFETY: as above. A cell value is its pointer.
unsafe impl<T> JsHandle for JsWrapper<'_, T> {}
// SAFETY: as above.
unsafe impl JsHandle for DirectValue<'_> {}

/// The result of a C++ function that can leave it empty.
#[repr(transparent)]
#[must_use]
pub(crate) struct OrEmpty<H>(JSValue, PhantomData<H>);

impl<H: JsHandle> OrEmpty<H> {
    pub(crate) const EMPTY: Self = Self(JSValue::ZERO, PhantomData);

    #[inline]
    pub(crate) fn get(self) -> Option<H> {
        // SAFETY: the declaration of the function says what it is, and the frame of the caller holds it.
        (!self.0.is_empty()).then(|| unsafe { H::from_raw(self.0) })
    }
}

impl<'a, T> From<Option<JsLocal<'a, T>>> for OrEmpty<JsLocal<'a, T>> {
    #[inline]
    fn from(value: Option<JsLocal<'a, T>>) -> Self {
        Self(value.map_or(JSValue::ZERO, JsLocal::to_js), PhantomData)
    }
}

pub(crate) type Maybe<'a, T = JSValue> = OrEmpty<JsLocal<'a, T>>;

/// Around a C++ function that can throw.
impl JsHeap<'_> {
    #[inline]
    #[track_caller]
    pub(crate) fn empty_is_throw<H: JsHandle>(
        &self,
        call: impl FnOnce() -> OrEmpty<H>,
    ) -> JsResult<H> {
        crate::call_null_is_throw(self.global_object(), || call().get())
    }

    #[inline]
    #[track_caller]
    pub(crate) fn null_is_throw<T>(&self, call: impl FnOnce() -> Option<T>) -> JsResult<T> {
        crate::call_null_is_throw(self.global_object(), call)
    }

    #[inline]
    #[track_caller]
    pub(crate) fn false_is_throw(&self, call: impl FnOnce() -> bool) -> JsResult<()> {
        crate::call_false_is_throw(self.global_object(), call)
    }

    #[inline]
    #[track_caller]
    pub(crate) fn unless_thrown<R>(&self, call: impl FnOnce() -> R) -> JsResult<R> {
        crate::call_check_slow(self.global_object(), call)
    }
}
