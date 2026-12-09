//! What structured clone needs of the engine: `src/jsc/bindings/webcore/SerializedScriptValue.cpp`.

use core::cell::{Cell, RefCell};
use core::marker::PhantomData;
use core::ops::Range;
use core::sync::atomic::{Ordering, compiler_fence};
use std::rc::Rc;

use bun_alloc::WTFStringImplStruct;
use bun_core::ffi::FfiSlice;
use bun_core::{AnyBitPattern, Unaligned, WTFString};
use bun_ptr::JsCell;

use super::{JsHeap, JsLocal, JsScope};
use crate::{
    JSArray, JSGlobalObject, JSObject, JSString, JSType, JSValue, JsResult, call_check_slow,
    call_false_is_throw, call_null_is_throw, call_zero_is_throw,
};

// ───────────────────────────── what a value is ─────────────────────────────

macro_rules! markers {
    ($($(#[$doc:meta])* $name:ident,)+) => {$($(#[$doc])* pub enum $name {})+};
}

markers! {
    BigInt,
    FinalObject,
    Map,
    Set,
    /// An array, a `Map` or a `Set`.
    Collection,
    /// A final object or an array.
    Indexed,
    /// An iterator over a `Map` or a `Set`.
    Entries,
    Buffer,
    BufferOrView,
    /// A typed array or a `DataView`.
    View,
    RegExp,
    Date,
    /// A `Boolean`, `Number`, `String` or `BigInt` object.
    Boxed,
    Error,
    Port,
    CryptoKey,
    WasmModule,
    WasmMemory,
    DomException,
    Certificate,
    KeyObject,
    /// What can become a `Boxed`.
    Primitive,
}

mod sealed {
    pub trait Handle: Copy {
        fn raw(self) -> crate::JSValue;
        fn from_raw(raw: crate::JSValue) -> Self;
    }
}
use sealed::Handle;

impl<T> Handle for JsLocal<'_, T> {
    #[inline]
    fn raw(self) -> JSValue {
        self.0
    }
    #[inline]
    fn from_raw(raw: JSValue) -> Self {
        JsLocal::from_raw(raw)
    }
}

macro_rules! not_for_script {
    ($($(#[$doc:meta])* $name:ident,)+) => {$(
        $(#[$doc])*
        #[repr(transparent)]
        #[derive(Clone, Copy)]
        pub struct $name<'a>(JsLocal<'a>);

        impl Handle for $name<'_> {
            #[inline]
            fn raw(self) -> JSValue {
                self.0.0
            }
            #[inline]
            fn from_raw(raw: JSValue) -> Self {
                Self(JsLocal::from_raw(raw))
            }
        }
    )+};
}

not_for_script! {
    /// What an object stores for a property: its value, a cell that stands for its accessors, or nothing.
    Slot,
    /// `JSC::GetterSetter`.
    Accessor,
    Structure,
    /// The `JSC::Structure` of plain objects with a writable data property in each slot, or a dictionary to copy for one.
    Shape,
}

impl<'a, T> From<JsLocal<'a, T>> for Slot<'a> {
    #[inline]
    fn from(value: JsLocal<'a, T>) -> Self {
        Self(value.as_value())
    }
}

/// Marks an object that no script has seen, or can see while `'h` borrows the heap.
pub struct Fresh<'h, T>(PhantomData<(&'h (), T)>);

/// Marks a value that is [`Fresh`] if it is a plain object, an array, a `Map` or a `Set`.
pub struct Made<'h>(PhantomData<&'h ()>);

/// A handle that C++ can leave empty.
#[repr(transparent)]
#[must_use]
pub struct OrEmpty<H>(H);

pub type Maybe<'a, T = JSValue> = OrEmpty<JsLocal<'a, T>>;

impl<H: Handle> OrEmpty<H> {
    #[inline]
    pub fn get(self) -> Option<H> {
        (!self.0.raw().is_empty()).then_some(self.0)
    }
}

#[derive(Clone, Copy)]
pub enum Kind<'a> {
    Empty,
    /// A number, a boolean, `null` or `undefined`.
    Immediate(JsLocal<'a>),
    String(JsLocal<'a, JSString>),
    BigInt(JsLocal<'a, BigInt>),
    Symbol,
    Accessor(Accessor<'a>),
    CustomAccessor,
    OtherCell,
    FinalObject(JsLocal<'a, FinalObject>),
    CompiledObject(JsLocal<'a, JSObject>),
    Array(JsLocal<'a, JSArray>),
    Map(JsLocal<'a, Map>),
    Set(JsLocal<'a, Set>),
    Buffer(JsLocal<'a, Buffer>),
    View(JsLocal<'a, View>),
    RegExp(JsLocal<'a, RegExp>),
    OtherObject(JsLocal<'a, JSObject>),
}

pub enum Class<'a> {
    Other,
    Date(JsLocal<'a, Date>),
    Boxed(JsLocal<'a, Boxed>),
    Error(JsLocal<'a, Error>),
    Port(JsLocal<'a, Port>),
    CryptoKey(JsLocal<'a, CryptoKey>),
    WasmModule(JsLocal<'a, WasmModule>),
    WasmMemory(JsLocal<'a, WasmMemory>),
    DomException(JsLocal<'a, DomException>),
    Certificate(JsLocal<'a, Certificate>),
    KeyObject(JsLocal<'a, KeyObject>),
}

#[repr(u8)]
#[expect(dead_code, reason = "C++ makes them")]
enum ClassTag {
    Other,
    Date,
    Boxed,
    Error,
    Port,
    CryptoKey,
    WasmModule,
    WasmMemory,
    DomException,
    Certificate,
    KeyObject,
}

#[inline]
pub fn kind<'a>(value: impl Into<Slot<'a>>) -> Kind<'a> {
    let value = value.into();
    common_kind(value).unwrap_or_else(|| uncommon_kind(value.raw()))
}

/// As [`kind`], if that is quick to tell.
#[inline]
pub fn common_kind(value: Slot<'_>) -> Option<Kind<'_>> {
    let raw = value.raw();
    if raw.is_empty() {
        return Some(Kind::Empty);
    }
    if !raw.is_cell() {
        return Some(Kind::Immediate(JsLocal::from_raw(raw)));
    }
    match raw.js_type() {
        JSType::String => Some(Kind::String(JsLocal::from_raw(raw))),
        JSType::FinalObject => Some(Kind::FinalObject(JsLocal::from_raw(raw))),
        JSType::Array => Some(Kind::Array(JsLocal::from_raw(raw))),
        _ => None,
    }
}

/// As `dynamicDowncast` does it for these classes (JSCast.h).
#[inline(never)]
fn uncommon_kind<'a>(raw: JSValue) -> Kind<'a> {
    match raw.js_type() {
        JSType::String => Kind::String(JsLocal::from_raw(raw)),
        JSType::FinalObject => Kind::FinalObject(JsLocal::from_raw(raw)),
        JSType::Array | JSType::DerivedArray => Kind::Array(JsLocal::from_raw(raw)),
        JSType::HeapBigInt => Kind::BigInt(JsLocal::from_raw(raw)),
        JSType::Symbol => Kind::Symbol,
        JSType::GetterSetter => Kind::Accessor(Accessor::from_raw(raw)),
        JSType::CustomGetterSetter => Kind::CustomAccessor,
        JSType::CompiledObject => Kind::CompiledObject(JsLocal::from_raw(raw)),
        JSType::Map => Kind::Map(JsLocal::from_raw(raw)),
        JSType::Set => Kind::Set(JsLocal::from_raw(raw)),
        JSType::ArrayBuffer => Kind::Buffer(JsLocal::from_raw(raw)),
        JSType::RegExpObject => Kind::RegExp(JsLocal::from_raw(raw)),
        kind if ViewType::from_js_type(kind).is_some() => Kind::View(JsLocal::from_raw(raw)),
        kind if kind.is_object() => Kind::OtherObject(JsLocal::from_raw(raw)),
        _ => Kind::OtherCell,
    }
}

#[inline]
pub fn class(object: JsLocal<'_, JSObject>) -> Class<'_> {
    let raw = object.0;
    match Bun__Clone__classOf(object) {
        ClassTag::Other => Class::Other,
        ClassTag::Date => Class::Date(JsLocal::from_raw(raw)),
        ClassTag::Boxed => Class::Boxed(JsLocal::from_raw(raw)),
        ClassTag::Error => Class::Error(JsLocal::from_raw(raw)),
        ClassTag::Port => Class::Port(JsLocal::from_raw(raw)),
        ClassTag::CryptoKey => Class::CryptoKey(JsLocal::from_raw(raw)),
        ClassTag::WasmModule => Class::WasmModule(JsLocal::from_raw(raw)),
        ClassTag::WasmMemory => Class::WasmMemory(JsLocal::from_raw(raw)),
        ClassTag::DomException => Class::DomException(JsLocal::from_raw(raw)),
        ClassTag::Certificate => Class::Certificate(JsLocal::from_raw(raw)),
        ClassTag::KeyObject => Class::KeyObject(JsLocal::from_raw(raw)),
    }
}

macro_rules! upcasts {
    ($($from:ty => $to:ty,)+) => {$(
        impl<'a, 'h> From<JsLocal<'a, $from>> for JsLocal<'a, $to> {
            #[inline]
            fn from(value: JsLocal<'a, $from>) -> Self {
                JsLocal::from_raw(value.0)
            }
        }
    )+};
}

upcasts! {
    FinalObject => JSObject,
    JSArray => JSObject,
    Map => JSObject,
    Set => JSObject,
    Buffer => JSObject,
    View => JSObject,
    RegExp => JSObject,
    FinalObject => Indexed,
    JSArray => Indexed,
    JSArray => Collection,
    Map => Collection,
    Set => Collection,
    Buffer => BufferOrView,
    View => BufferOrView,
    JSString => Primitive,
    BigInt => Primitive,
    Fresh<'h, FinalObject> => Fresh<'h, JSObject>,
    Fresh<'h, JSArray> => Fresh<'h, JSObject>,
    Fresh<'h, Map> => Fresh<'h, JSObject>,
    Fresh<'h, Set> => Fresh<'h, JSObject>,
    Fresh<'h, FinalObject> => Made<'h>,
    Fresh<'h, JSArray> => Made<'h>,
    Fresh<'h, Map> => Made<'h>,
    Fresh<'h, Set> => Made<'h>,
    Fresh<'h, JSObject> => Made<'h>,
}

impl<'a> JsLocal<'a, Primitive> {
    #[inline]
    pub fn boolean(value: bool) -> Self {
        JsLocal::from_raw(JSValue::js_boolean(value))
    }

    #[inline]
    pub fn int32(value: i32) -> Self {
        JsLocal::from_raw(JSValue::js_number_from_int32(value))
    }

    /// One of [`Elements::Values`]. `None` for a hole, `undefined` for what would be a cell.
    pub fn decode(bits: u64) -> Option<Self> {
        let value = JSValue::from_encoded(bits as usize);
        Some(match value {
            _ if value.is_empty() => return None,
            _ if value.is_int32() => Self::int32(value.as_int32()),
            _ if value.is_number() => Self::number(value.as_double()),
            _ if value.is_boolean() || value.is_null() => JsLocal::from_raw(value),
            _ => JsLocal::from_raw(JSValue::UNDEFINED),
        })
    }

    /// Of any bits. There is only one NaN.
    #[inline]
    pub fn number(value: f64) -> Self {
        JsLocal::from_raw(JSValue::js_number(JSValue::purify_nan(value)))
    }
}

impl<'a, T> JsLocal<'a, T> {
    /// What tells one cell from another while both are alive.
    #[inline]
    pub fn address(self) -> usize {
        self.0.encoded()
    }
}

impl<'a, 'h, T> JsLocal<'a, Fresh<'h, T>> {
    /// To read it.
    #[inline]
    pub fn as_seen(self) -> JsLocal<'a, T> {
        JsLocal::from_raw(self.0)
    }
}

impl<'a, 'h> JsLocal<'a, Made<'h>> {
    /// Panics if `value` is what has to be [`Fresh`].
    #[inline]
    pub fn leaf<T>(value: JsLocal<'a, T>) -> Self {
        let made = Self::from_raw(value.0);
        assert!(made.object().is_none());
        made
    }

    #[inline]
    pub fn object(self) -> Option<JsLocal<'a, Fresh<'h, JSObject>>> {
        matches!(
            self.0.js_type(),
            JSType::FinalObject | JSType::Array | JSType::DerivedArray | JSType::Map | JSType::Set
        )
        .then(|| JsLocal::from_raw(self.0))
    }

    #[inline]
    pub fn final_object(self) -> Option<JsLocal<'a, Fresh<'h, FinalObject>>> {
        (self.0.js_type() == JSType::FinalObject).then(|| JsLocal::from_raw(self.0))
    }

    #[inline]
    pub fn array(self) -> Option<JsLocal<'a, Fresh<'h, JSArray>>> {
        (self.0.js_type() == JSType::Array).then(|| JsLocal::from_raw(self.0))
    }

    #[inline]
    pub fn map(self) -> Option<JsLocal<'a, Fresh<'h, Map>>> {
        (self.0.js_type() == JSType::Map).then(|| JsLocal::from_raw(self.0))
    }

    #[inline]
    pub fn set(self) -> Option<JsLocal<'a, Fresh<'h, Set>>> {
        (self.0.js_type() == JSType::Set).then(|| JsLocal::from_raw(self.0))
    }
}

unsafe extern "C" {
    safe fn Bun__Clone__classOf(object: JsLocal<'_, JSObject>) -> ClassTag;
    #[link_name = "Bun__Clone__isMarkedAsUncloneable"]
    pub safe fn is_marked_as_uncloneable(heap: &JsHeap<'_>, object: JsLocal<'_, JSObject>) -> bool;
    #[link_name = "Bun__Clone__isMarkedAsUntransferable"]
    pub safe fn is_marked_as_untransferable(
        heap: &JsHeap<'_>,
        object: JsLocal<'_, JSObject>,
    ) -> bool;
    safe fn Bun__Clone__clonesAsPlainObject(
        global: &JSGlobalObject,
        object: JsLocal<'_, JSObject>,
    ) -> bool;
    /// The one that has the classes of Bun.
    ///
    /// # Safety
    /// As [`JsHeap::global`].
    #[link_name = "Bun__Clone__defaultGlobal"]
    pub fn default_global<'h>(heap: &'h JsHeap<'_>) -> &'h JSGlobalObject;
    safe fn Bun__Clone__mayHaveToStop(heap: &JsHeap<'_>) -> bool;
    safe fn Bun__Clone__checkOutOfMemory(heap: &JsHeap<'_>) -> bool;
}

/// It can give `object` another class.
pub fn clones_as_plain_object<'a>(cx: &mut JsScope<'a>, object: JsLocal<'a, JSObject>) -> bool {
    Bun__Clone__clonesAsPlainObject(cx.global(), object)
}

/// As [`check_termination`], and throws if an allocation went over the limit of the heap.
#[inline]
pub fn check_before_allocating(heap: &JsHeap<'_>) -> JsResult<()> {
    #[cold]
    fn check(heap: &JsHeap<'_>) -> JsResult<()> {
        check_termination(heap)?;
        call_false_is_throw(heap.global_object(), || Bun__Clone__checkOutOfMemory(heap))
    }
    if Bun__Clone__mayHaveToStop(heap) {
        return check(heap);
    }
    Ok(())
}

/// `Err` once a timeout or `worker.terminate()` asks the script to stop.
#[inline]
pub fn check_termination(heap: &JsHeap<'_>) -> JsResult<()> {
    #[cold]
    fn check(heap: &JsHeap<'_>) -> JsResult<()> {
        call_check_slow(heap.global_object(), || ())
    }
    if Bun__Clone__mayHaveToStop(heap) {
        return check(heap);
    }
    Ok(())
}

#[inline]
fn or_thrown<'a, T>(
    global: &JSGlobalObject,
    f: impl FnOnce() -> JSValue,
) -> JsResult<JsLocal<'a, T>> {
    call_zero_is_throw(global, f).map(JsLocal::from_raw)
}

#[inline]
fn or_absent<'a, T>(
    global: &JSGlobalObject,
    f: impl FnOnce() -> Maybe<'a, T>,
) -> JsResult<Option<JsLocal<'a, T>>> {
    call_check_slow(global, f).map(OrEmpty::get)
}

// ───────────────────────────── roots ─────────────────────────────

#[derive(Default)]
pub struct RawRoots(JsCell<Vec<JSValue>>);

/// A list that the collector sees.
pub struct Roots<'w, H>(&'w RawRoots, PhantomData<H>);

impl<H> Clone for Roots<'_, H> {
    #[inline]
    fn clone(&self) -> Self {
        *self
    }
}
impl<H> Copy for Roots<'_, H> {}

impl RawRoots {
    #[inline]
    fn push(&self, value: JSValue) {
        self.0.with_mut(|list| list.push(value));
    }

    #[inline]
    fn truncate(&self, length: usize) {
        self.0.with_mut(|list| list.truncate(length));
    }

    /// For C++ that adds nothing to the list.
    #[inline]
    fn starting_at(&self, start: usize) -> FfiSlice<'_, JSValue> {
        FfiSlice::new(&self.0.get()[start..])
    }
}

impl<H: Handle> Roots<'_, H> {
    #[inline]
    pub fn push(self, value: H) {
        self.0.push(value.raw());
    }

    /// Leaves a slot for [`set`](Self::set).
    #[inline]
    pub fn push_empty(self) {
        self.0.push(JSValue::ZERO);
    }

    #[inline]
    #[expect(clippy::len_without_is_empty)]
    pub fn len(self) -> usize {
        self.0.0.get().len()
    }

    #[inline]
    pub fn get(self, index: usize) -> Option<H> {
        OrEmpty(H::from_raw(*self.0.0.get().get(index)?)).get()
    }

    #[inline]
    pub fn set(self, index: usize, value: H) {
        self.0.0.with_mut(|list| list[index] = value.raw());
    }

    #[inline]
    pub fn truncate(self, length: usize) {
        self.0.truncate(length);
    }

    /// Replaces everything with empty slots.
    pub fn reset(self, length: usize) {
        self.0.truncate(0);
        self.0.0.with_mut(|list| list.resize(length, JSValue::ZERO));
    }

    #[inline]
    pub fn position(self, address: usize) -> Option<usize> {
        let list = self.0.0.get();
        list.iter().position(|it| it.encoded() == address)
    }
}

/// [`Roots`] without empty slots.
#[derive(Clone, Copy)]
pub struct Values<'w, 'a>(Roots<'w, JsLocal<'a>>);

impl<'w, 'a> Values<'w, 'a> {
    #[inline]
    pub fn new(roots: Roots<'w, Self>) -> Self {
        Self(Roots(roots.0, PhantomData))
    }

    #[inline]
    pub fn push(self, value: JsLocal<'a>) {
        self.0.push(value);
    }

    #[inline]
    #[expect(clippy::len_without_is_empty)]
    pub fn len(self) -> usize {
        self.0.len()
    }

    #[inline]
    pub fn get(self, index: usize) -> Option<JsLocal<'a>> {
        self.0.get(index)
    }

    #[inline]
    pub fn truncate(self, length: usize) {
        self.0.truncate(length);
    }
}

// HOST_EXPORT(Bun__CloneRoots__push, c)
pub fn push_root(roots: &bun_jsc::bindgen::clone::RawRoots, value: JSValue) {
    roots.push(value);
}

/// What a VM keeps from one clone to the next.
pub struct Workspace<S> {
    state: Cell<State>,
    /// The address of the global object of `shapes`.
    realm: Cell<usize>,
    /// Empty unless it is in use.
    temporary: [RawRoots; 6],
    structures: RawRoots,
    shapes: RawRoots,
    strings: RawRoots,
    /// For the clones that start while this one is in use. Those that are in use come first.
    nested: JsCell<Vec<Rc<Self>>>,
    nested_in_use: Cell<usize>,
    scratch: RefCell<S>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum State {
    InUse,
    Free,
    /// Since the full collection before.
    Idle,
}

/// The lists that outlast a call. Between calls they keep nothing alive.
#[derive(Clone, Copy)]
pub struct Remembered<'w, 'a> {
    /// All of them, or none.
    pub structures: Roots<'w, Structure<'a>>,
    /// Of this realm. A slot can have become empty.
    pub shapes: Roots<'w, Shape<'a>>,
    /// As `structures`.
    pub strings: Roots<'w, JsLocal<'a, JSString>>,
}

pub type Temporary<'w, A, B, C, D, E = (), F = ()> = (
    Roots<'w, A>,
    Roots<'w, B>,
    Roots<'w, C>,
    Roots<'w, D>,
    Roots<'w, E>,
    Roots<'w, F>,
);

bun_opaque::opaque_handle! {
    pub struct SlotVisitor;
    /// `JSC::Heap`, at the end of a collection.
    pub struct Survivors;
}

unsafe extern "C" {
    safe fn Bun__Clone__visit(visitor: &SlotVisitor, values: &FfiSlice<'_, JSValue>);
    fn Bun__Clone__hasSurvived(survivors: &Survivors, cell: JSValue) -> bool;
}

pub trait HasHeap<'a> {
    fn heap(&self) -> &JsHeap<'a>;
}

impl<'a> HasHeap<'a> for &JsHeap<'a> {
    #[inline]
    fn heap(&self) -> &JsHeap<'a> {
        self
    }
}

impl<'a> HasHeap<'a> for &mut JsScope<'a> {
    #[inline]
    fn heap(&self) -> &JsHeap<'a> {
        &self.heap
    }
}

impl<S: Default> Workspace<S> {
    /// Of each list.
    const MAX_KEPT_ROOTS: usize = 1 << 16;
    const MAX_KEPT_ROOTS_AFTER_FULL_COLLECTION: usize = 1 << 10;

    /// # Safety
    /// Every collection in the VM of this thread calls [`visit`](Self::visit) and [`forget`](Self::forget).
    pub unsafe fn new() -> Self {
        Self {
            state: Cell::new(State::Free),
            realm: Cell::default(),
            temporary: Default::default(),
            structures: RawRoots::default(),
            shapes: RawRoots::default(),
            strings: RawRoots::default(),
            nested: JsCell::default(),
            nested_in_use: Cell::default(),
            scratch: RefCell::default(),
        }
    }

    /// The temporary lists start empty.
    #[inline]
    pub fn enter<'a, Cx: HasHeap<'a>, A, B, C, D, E, F, R>(
        &self,
        cx: Cx,
        work: impl FnOnce(Cx, &mut S, Temporary<'_, A, B, C, D, E, F>, Remembered<'_, 'a>) -> R,
    ) -> R {
        let nested = self.is_in_use().then(|| self.nest());
        let this = nested.as_deref().unwrap_or(self);
        this.take(cx.heap());
        let [a, b, c, d, e, f] = &this.temporary;
        let result = work(
            cx,
            &mut this.scratch.borrow_mut(),
            (
                Roots(a, PhantomData),
                Roots(b, PhantomData),
                Roots(c, PhantomData),
                Roots(d, PhantomData),
                Roots(e, PhantomData),
                Roots(f, PhantomData),
            ),
            this.remembered(),
        );
        this.give_back();
        if let Some(nested) = nested {
            self.unnest(nested);
        }
        result
    }

    /// As [`enter`](Self::enter), for what needs little of it. `None` if it is in use.
    #[inline]
    pub fn enter_briefly<'a, R>(
        &self,
        heap: &JsHeap<'a>,
        work: impl FnOnce(&mut S, Remembered<'_, 'a>) -> Option<R>,
    ) -> Option<R> {
        if self.is_in_use() {
            return None;
        }
        self.take(heap);
        let result = work(&mut self.scratch.borrow_mut(), self.remembered());
        self.state.set(State::Free);
        result
    }

    #[inline]
    fn remembered<'a>(&self) -> Remembered<'_, 'a> {
        Remembered {
            structures: Roots(&self.structures, PhantomData),
            shapes: Roots(&self.shapes, PhantomData),
            strings: Roots(&self.strings, PhantomData),
        }
    }

    fn all(&self) -> impl Iterator<Item = &Self> {
        core::iter::once(self).chain(self.nested.get().iter().map(|it| &**it))
    }

    #[inline]
    fn is_in_use(&self) -> bool {
        self.state.get() == State::InUse
    }

    #[inline]
    fn take(&self, heap: &JsHeap<'_>) {
        self.state.set(State::InUse);
        let realm = core::ptr::from_ref(heap).addr();
        if self.realm.replace(realm) != realm {
            self.shapes.truncate(0);
        }
    }

    #[cold]
    fn nest(&self) -> Rc<Self> {
        let index = self.nested_in_use.replace(self.nested_in_use.get() + 1);
        self.nested.with_mut(|nested| {
            if index == nested.len() {
                // SAFETY: `visit` and `forget` include it.
                nested.push(Rc::new(unsafe { Self::new() }));
            }
            Rc::clone(&nested[index])
        })
    }

    #[cold]
    fn unnest(&self, _: Rc<Self>) {
        let length = self.nested_in_use.replace(self.nested_in_use.get() - 1);
        self.nested.with_mut(|nested| nested.truncate(length));
    }

    #[inline]
    fn give_back(&self) {
        let mut capacities = 0;
        for list in &self.temporary {
            list.0.with_mut(Vec::clear);
            capacities |= list.0.get().capacity();
        }
        if capacities > Self::MAX_KEPT_ROOTS {
            self.free_temporary();
        }
        self.state.set(State::Free);
    }

    #[cold]
    fn free_temporary(&self) {
        for list in &self.temporary {
            list.0.set(Vec::new());
        }
    }

    /// On any thread, while the thread of the VM waits for the collector.
    pub fn visit(&self, visitor: &SlotVisitor) {
        for it in self.all().take_while(|it| it.is_in_use()) {
            let remembered = [&it.structures, &it.shapes, &it.strings];
            for list in it.temporary.iter().chain(remembered) {
                Bun__Clone__visit(visitor, &list.starting_at(0));
            }
        }
    }

    /// As [`visit`](Self::visit), before anything is swept.
    pub fn forget(&self, survivors: &Survivors) {
        // SAFETY: it survived the collection before, or is younger.
        let is_dead =
            |it: JSValue| !it.is_empty() && !unsafe { Bun__Clone__hasSurvived(survivors, it) };
        for it in self.all().skip_while(|it| it.is_in_use()) {
            if it.structures.0.get().iter().copied().any(is_dead) {
                it.structures.truncate(0);
            }
            it.shapes.0.with_mut(|shapes| {
                let dead = shapes.iter_mut().filter(|it| is_dead(**it));
                dead.for_each(|it| *it = JSValue::ZERO);
            });
            it.strings.truncate(0);
        }
    }

    /// After a full collection. Frees what is only kept to be used again, if it is much or has not been used.
    pub fn trim(&self, is_large: impl FnOnce(&S) -> bool) {
        if self.is_in_use() {
            return;
        }
        self.nested.set(Vec::new());
        let mut capacities = self.temporary.iter().map(|it| it.0.get().capacity());
        if self.state.replace(State::Idle) == State::Idle
            || capacities.any(|it| it > Self::MAX_KEPT_ROOTS_AFTER_FULL_COLLECTION)
            || is_large(&self.scratch.borrow())
        {
            for list in [&self.structures, &self.shapes, &self.strings] {
                list.0.set(Vec::new());
            }
            self.free_temporary();
            self.scratch.take();
        }
    }
}

// ───────────────────────────── strings ─────────────────────────────

/// Latin-1, or UTF-16 at any alignment.
#[derive(Clone, Copy)]
pub struct Text<'t> {
    bytes: &'t [u8],
    pub is_8bit: bool,
}

impl<'t> Text<'t> {
    #[inline]
    pub fn new(bytes: &'t [u8], is_8bit: bool) -> Self {
        Self { bytes, is_8bit }
    }

    #[inline]
    pub fn bytes(self) -> &'t [u8] {
        self.bytes
    }
}

/// Bytes that can change at any time: a mapped file, or a buffer that another thread fills. They can only be copied.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Input<'i> {
    start: *const u8,
    length: usize,
    lifetime: PhantomData<&'i [Cell<u8>]>,
}

impl<'i> From<&'i [u8]> for Input<'i> {
    #[inline]
    fn from(bytes: &'i [u8]) -> Self {
        Self {
            start: bytes.as_ptr(),
            length: bytes.len(),
            lifetime: PhantomData,
        }
    }
}

impl Input<'_> {
    #[inline]
    pub fn len(self) -> usize {
        self.length
    }

    #[inline]
    pub fn is_empty(self) -> bool {
        self.length == 0
    }

    #[inline]
    pub fn split_at(self, at: usize) -> Option<(Self, Self)> {
        let (length, start) = (self.length.checked_sub(at)?, self.start.wrapping_add(at));
        Some((
            Self { length: at, ..self },
            Self {
                start,
                length,
                ..self
            },
        ))
    }

    /// In the byte order of the machine.
    #[inline]
    pub fn first<T: AnyBitPattern>(self) -> Option<T> {
        let start = self.start.cast::<Unaligned<T>>();
        // SAFETY: there are enough bytes, and any make a `T`. It is volatile so that each use of the result sees the same.
        (self.length >= size_of::<T>()).then(|| unsafe { start.read_volatile() }.get())
    }

    #[inline]
    pub fn last<T: AnyBitPattern>(self) -> Option<T> {
        let before = self.length.checked_sub(size_of::<T>())?;
        self.split_at(before)?.1.first()
    }

    pub fn chunks<T: AnyBitPattern>(self) -> impl ExactSizeIterator<Item = T> {
        (0..self.length / size_of::<T>()).map(move |index| {
            let rest = self.split_at(index * size_of::<T>()).unwrap().1;
            rest.first().unwrap()
        })
    }

    /// As many as fit.
    #[inline]
    pub fn copy_to(self, to: &mut [u8]) {
        let count = self.length.min(to.len());
        if count != 0 {
            // SAFETY: both have `count` bytes, and what `to` borrows is no input.
            unsafe { core::ptr::copy_nonoverlapping(self.start, to.as_mut_ptr(), count) };
        }
        // What reads the copy must not become a read of the input.
        compiler_fence(Ordering::SeqCst);
    }

    /// `None` if there is no memory for it.
    pub fn try_to_vec(self) -> Option<Vec<u8>> {
        let mut copy = Vec::new();
        copy.try_reserve_exact(self.length).ok()?;
        if !self.is_empty() {
            // SAFETY: both have room for `length` bytes, which this initializes.
            unsafe {
                core::ptr::copy_nonoverlapping(self.start, copy.as_mut_ptr(), self.length);
                copy.set_len(self.length);
            }
        }
        compiler_fence(Ordering::SeqCst);
        Some(copy)
    }

    /// As [`pack`].
    #[inline]
    pub fn pack(self) -> u128 {
        let length = self.length as u32;
        if let (Some(first), Some(last)) = (self.first::<u64>(), self.last::<u64>()) {
            let rest = last.unbounded_shr(128 - 8 * length);
            return u128::from(rest) << 64 | u128::from(first);
        }
        if let (Some(first), Some(last)) = (self.first::<u32>(), self.last::<u32>()) {
            return (u64::from(last) << (8 * length - 32) | u64::from(first)).into();
        }
        let byte = |at| Some(u32::from(self.split_at(at)?.1.first::<u8>()?) << (8 * at));
        (0..3).map_while(byte).sum::<u32>().into()
    }
}

const _: () = assert!(cfg!(target_endian = "little"));

/// As [`Text`].
#[repr(C)]
#[derive(Clone, Copy)]
pub struct TextInput<'i> {
    pub bytes: Input<'i>,
    pub is_8bit: bool,
}

impl<'i> From<Text<'i>> for TextInput<'i> {
    #[inline]
    fn from(text: Text<'i>) -> Self {
        Self {
            bytes: text.bytes.into(),
            is_8bit: text.is_8bit,
        }
    }
}

#[repr(C)]
struct RawText<'t> {
    bytes: FfiSlice<'t>,
    is_8bit: bool,
}

impl<'t> From<Text<'t>> for RawText<'t> {
    #[inline]
    fn from(text: Text<'t>) -> Self {
        Self {
            bytes: text.bytes.into(),
            is_8bit: text.is_8bit,
        }
    }
}

/// The characters of a JS string, where they are.
pub struct Characters<'h, 'a> {
    owner: JsLocal<'a, JSString>,
    string: &'h WTFStringImplStruct,
}

pub fn retain(string: &WTFStringImplStruct) -> WTFString {
    // SAFETY: it is alive, and only C++ makes one.
    unsafe { WTFString::clone_from_raw(core::ptr::from_ref(string).cast_mut()) }
}

impl core::ops::Deref for Characters<'_, '_> {
    type Target = WTFStringImplStruct;
    #[inline]
    fn deref(&self) -> &WTFStringImplStruct {
        self.string
    }
}

impl Drop for Characters<'_, '_> {
    #[inline]
    fn drop(&mut self) {
        self.owner.keep_alive();
    }
}

unsafe extern "C" {
    safe fn Bun__Clone__resolvedString<'h>(
        string: JsLocal<'_, JSString>,
    ) -> Option<&'h WTFStringImplStruct>;
    safe fn Bun__Clone__resolveString<'h>(
        heap: &'h JsHeap<'_>,
        string: JsLocal<'_, JSString>,
    ) -> Option<&'h WTFStringImplStruct>;
    /// Neither a rope nor a part of another string.
    #[link_name = "Bun__Clone__ownsItsCharacters"]
    pub safe fn owns_its_characters(string: JsLocal<'_, JSString>) -> bool;
    /// The same for the same text in either encoding.
    #[link_name = "Bun__Clone__hash"]
    pub safe fn hash(string: &WTFStringImplStruct) -> u32;
    safe fn Bun__Clone__atomIfLatin1(
        heap: &JsHeap<'_>,
        string: &WTFStringImplStruct,
        atom: &mut bun_core::String,
    ) -> bool;
    fn Bun__Clone__createString(
        heap: &JsHeap<'_>,
        characters: *const u8,
        byte_length: usize,
        is_8bit: bool,
    ) -> JSValue;
    /// It takes a copy to make a [`SharedString`] of it.
    #[link_name = "Bun__Clone__belongsToItsThread"]
    pub safe fn belongs_to_its_thread(string: &WTFStringImplStruct) -> bool;
    safe fn Bun__Clone__tryShare(string: &WTFStringImplStruct) -> Option<SharedString>;
    safe fn Bun__Clone__adoptString(heap: &JsHeap<'_>, string: SharedString) -> JSValue;
}

/// A rope is resolved, which fails when there is no memory for it.
#[inline]
pub fn characters<'h, 'a>(
    heap: &'h JsHeap<'a>,
    owner: JsLocal<'a, JSString>,
) -> JsResult<Characters<'h, 'a>> {
    #[cold]
    fn resolve<'h>(
        heap: &'h JsHeap<'_>,
        rope: JsLocal<'_, JSString>,
    ) -> JsResult<&'h WTFStringImplStruct> {
        call_null_is_throw(heap.global_object(), || {
            Bun__Clone__resolveString(heap, rope)
        })
    }
    let string = match Bun__Clone__resolvedString(owner) {
        Some(string) => string,
        None => resolve(heap, owner)?,
    };
    Ok(Characters { owner, string })
}

/// `None` for a rope.
#[inline]
pub fn resolved_characters<'h, 'a>(
    _: &'h JsHeap<'a>,
    owner: JsLocal<'a, JSString>,
) -> Option<Characters<'h, 'a>> {
    let string = Bun__Clone__resolvedString(owner)?;
    Some(Characters { owner, string })
}

/// The atom of a 16-bit string that could be an 8-bit one.
pub fn atom_if_latin1(heap: &JsHeap<'_>, string: &WTFStringImplStruct) -> Option<bun_core::String> {
    let mut atom = bun_core::String::EMPTY;
    Bun__Clone__atomIfLatin1(heap, string, &mut atom).then_some(atom)
}

#[inline]
pub fn create_string<'a, 'i>(
    heap: &JsHeap<'a>,
    text: impl Into<TextInput<'i>>,
) -> JsResult<JsLocal<'a, JSString>> {
    let TextInput { bytes, is_8bit } = text.into();
    // SAFETY: C++ copies `bytes`.
    or_thrown(heap.global_object(), || unsafe {
        Bun__Clone__createString(heap, bytes.start, bytes.length, is_8bit)
    })
}

/// A string that any number of threads can hold.
#[repr(transparent)]
#[derive(Clone)]
pub struct SharedString(WTFString);

// SAFETY: it belongs to no VM. Its count is atomic, and `makeThreadShareable` has left nothing else to write.
unsafe impl Send for SharedString {}
// SAFETY: as above.
unsafe impl Sync for SharedString {}

impl core::ops::Deref for SharedString {
    type Target = WTFStringImplStruct;
    #[inline]
    fn deref(&self) -> &WTFStringImplStruct {
        &self.0
    }
}

impl SharedString {
    /// `None` if there is no memory for a copy.
    #[inline]
    pub fn try_new(string: &WTFStringImplStruct) -> Option<Self> {
        Bun__Clone__tryShare(string)
    }

    #[inline]
    pub fn into_js<'a>(self, heap: &JsHeap<'a>) -> JsLocal<'a, JSString> {
        JsLocal::from_raw(Bun__Clone__adoptString(heap, self))
    }
}

// ───────────────────────────── reading properties ─────────────────────────────

/// Property names.
#[derive(Default)]
pub struct Names {
    pub entries: Vec<Name>,
    pub indices: Vec<u32>,
    characters: Vec<u8>,
    long: Vec<WTFString>,
}

#[derive(Clone, Copy)]
pub struct Name {
    /// The characters and zeros. If they do not fit, where they start in `characters`, or the index in `long`.
    place: [u8; 16],
    /// `u8::MAX` if it is in `long`.
    byte_length: u8,
    is_8bit: bool,
    pub hash: u32,
    /// Where the function that listed the name says that the value is.
    pub slot: i32,
    /// For whoever reads the list. It starts as `u32::MAX`.
    pub note: u32,
}

/// The lengths of the lists in [`Names`].
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Mark {
    entries: u32,
    pub indices: u32,
    characters: u32,
    long: u32,
}

impl Mark {
    /// To rewind to it removes nothing.
    pub const END: Self = Self {
        entries: u32::MAX,
        indices: u32::MAX,
        characters: u32::MAX,
        long: u32::MAX,
    };
}

/// Up to 16 bytes as a number, with zeros after them.
#[inline]
pub fn pack(bytes: &[u8]) -> u128 {
    Input::from(bytes).pack()
}

impl Name {
    /// What [`pack`] makes of it, and its length.
    #[inline]
    pub fn short_latin1(&self) -> Option<(u128, usize)> {
        (self.is_8bit && self.byte_length <= 16)
            .then_some((u128::from_le_bytes(self.place), self.byte_length.into()))
    }

    #[inline]
    pub fn is_long(&self) -> bool {
        self.byte_length == u8::MAX
    }
}

impl Names {
    /// In bytes.
    const MAX_COPIED: usize = 128;

    /// The atom of a name that has not been copied.
    #[inline]
    pub fn long(&self, name: &Name) -> Option<&WTFString> {
        (name.is_long()).then(|| &self.long[u128::from_le_bytes(name.place) as usize])
    }

    #[inline]
    pub fn text<'n>(&'n self, name: &'n Name) -> Text<'n> {
        let (place, length) = (u128::from_le_bytes(name.place) as usize, name.byte_length);
        let bytes = match length {
            ..=16 => &name.place[..length.into()],
            u8::MAX => self.long[place].byte_slice(),
            _ => &self.characters[place..][..length.into()],
        };
        Text::new(bytes, name.is_8bit)
    }

    #[inline]
    pub fn mark(&self) -> Mark {
        Mark {
            entries: self.entries.len() as u32,
            indices: self.indices.len() as u32,
            characters: self.characters.len() as u32,
            long: self.long.len() as u32,
        }
    }

    #[inline]
    pub fn rewind(&mut self, to: Mark) {
        self.entries.truncate(to.entries as usize);
        self.indices.truncate(to.indices as usize);
        self.characters.truncate(to.characters as usize);
        self.long.truncate(to.long as usize);
    }

    #[inline]
    pub fn clear(&mut self) {
        self.entries.clear();
        self.indices.clear();
        self.characters.clear();
        self.long.clear();
    }

    #[inline]
    fn added_by<R>(&mut self, list: impl FnOnce(&mut Self) -> R) -> (R, Range<usize>) {
        let start = self.entries.len();
        let result = list(self);
        (result, start..self.entries.len())
    }

    #[inline(never)]
    fn keep_aside(&mut self, name: &WTFStringImplStruct) -> (u64, u8) {
        let bytes = name.byte_slice();
        if bytes.len() > Self::MAX_COPIED || self.characters.len() > i32::MAX as usize {
            self.long.push(retain(name));
            return (self.long.len() as u64 - 1, u8::MAX);
        }
        self.characters.extend_from_slice(bytes);
        (
            (self.characters.len() - bytes.len()) as u64,
            bytes.len() as u8,
        )
    }
}

// HOST_EXPORT(Bun__CloneNames__push, c)
pub fn push_name(
    names: &mut bun_jsc::bindgen::clone::Names,
    name: &bun_alloc::WTFStringImplStruct,
    hash: u32,
    slot: i32,
) {
    let (place, byte_length) = match name.byte_slice() {
        short if short.len() <= 16 => (pack(short), short.len() as u8),
        _ => {
            let (place, byte_length) = names.keep_aside(name);
            (place.into(), byte_length)
        }
    };
    names.entries.push(Name {
        place: place.to_le_bytes(),
        byte_length,
        is_8bit: name.is_8bit(),
        hash,
        slot,
        note: u32::MAX,
    });
}

// HOST_EXPORT(Bun__CloneNames__pushIndex, c)
pub fn push_index(names: &mut bun_jsc::bindgen::clone::Names, index: u32) {
    names.indices.push(index);
}

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Listing {
    /// The class finds its properties in a way of its own.
    None,
    /// True of every object with this structure.
    OfStructure,
    /// True of this object until JavaScript runs.
    OfObject,
}

#[repr(u8)]
#[expect(dead_code, reason = "C++ makes them")]
enum StorageTag {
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

/// For [`Elements::Values`].
#[inline]
pub fn encodes_cell(value: u64) -> bool {
    JSValue::from_encoded(value as usize).is_cell()
}

/// What x64 makes of `0 / 0`. The engine lets in no NaN from elsewhere.
#[inline]
pub fn is_negative_nan(value: JsLocal<'_>) -> bool {
    value.0.encoded() as u64 >> 48 == 0xFFFA
}

/// For [`Elements::Values`]. `None` for a cell, `undefined` for a hole.
#[inline]
pub fn decode_immediate<'a>(value: u64) -> Option<JsLocal<'a>> {
    let value = JSValue::from_encoded(value as usize);
    let or_undefined = if value.is_empty() {
        JSValue::UNDEFINED
    } else {
        value
    };
    (!value.is_cell()).then(|| JsLocal::from_raw(or_undefined))
}

#[expect(improper_ctypes, reason = "C++ only hands `Names` back")]
unsafe extern "C" {
    /// No other structure has it while this one is alive.
    #[link_name = "Bun__Clone__structureID"]
    pub safe fn structure_id(object: JsLocal<'_, FinalObject>) -> u32;
    #[link_name = "Bun__Clone__structure"]
    pub safe fn structure<'a>(object: JsLocal<'a, FinalObject>) -> Structure<'a>;
    #[link_name = "Bun__Clone__hasElements"]
    pub safe fn has_elements(object: JsLocal<'_, FinalObject>) -> bool;
    /// What [`list_slots`] is good for.
    #[link_name = "Bun__Clone__listing"]
    pub safe fn listing(object: JsLocal<'_, FinalObject>) -> Listing;
    safe fn Bun__Clone__listSlots(
        heap: &JsHeap<'_>,
        object: JsLocal<'_, FinalObject>,
        names: &mut Names,
    );
    /// Of the enumerable elements, in ascending order.
    #[link_name = "Bun__Clone__listIndices"]
    pub safe fn list_indices(object: JsLocal<'_, FinalObject>, names: &mut Names);
    safe fn Bun__Clone__listCompiledFields(
        heap: &JsHeap<'_>,
        object: JsLocal<'_, JSObject>,
        names: &mut Names,
        values: &RawRoots,
        next_index: i32,
    ) -> bool;
    safe fn Bun__Clone__listNames(
        global: &JSGlobalObject,
        object: JsLocal<'_, JSObject>,
        names: &mut Names,
    ) -> bool;
    /// False if [`list_names`] finds nothing.
    #[link_name = "Bun__Clone__mayHaveNames"]
    pub safe fn may_have_names(collection: JsLocal<'_, Collection>) -> bool;
    #[link_name = "Bun__Clone__slot"]
    pub safe fn slot<'a>(object: JsLocal<'a, FinalObject>, slot: i32) -> Slot<'a>;
    safe fn Bun__Clone__inlineSize(object: JsLocal<'_, FinalObject>) -> u32;
    safe fn Bun__Clone__inlineCapacityOf(object: JsLocal<'_, FinalObject>) -> u32;
    fn Bun__Clone__inlineSlot<'a>(object: JsLocal<'a, FinalObject>, index: u32) -> Slot<'a>;
    fn Bun__Clone__setInlineSlot(
        heap: &JsHeap<'_>,
        object: JsLocal<'_, Fresh<'_, FinalObject>>,
        index: u32,
        value: JsLocal<'_>,
    );
    safe fn Bun__Clone__callGetter(
        global: &JSGlobalObject,
        object: JsLocal<'_, JSObject>,
        accessor: Accessor<'_>,
    ) -> JSValue;
    safe fn Bun__Clone__getOwnProperty<'a>(
        global: &JSGlobalObject,
        object: JsLocal<'a, JSObject>,
        name: &RawText<'_>,
        atom: Option<&WTFStringImplStruct>,
    ) -> Maybe<'a>;
    #[link_name = "Bun__Clone__arrayLength"]
    pub safe fn array_length(array: JsLocal<'_, JSArray>) -> u32;
    #[link_name = "Bun__Clone__element"]
    pub safe fn element<'a>(object: JsLocal<'a, Indexed>, index: u32) -> Slot<'a>;
    /// The elements from there on are in a hash table.
    #[link_name = "Bun__Clone__vectorLength"]
    pub safe fn vector_length(array: JsLocal<'_, JSArray>) -> u32;
    /// There is no element from `index` up to the result, which is at most `end`.
    #[link_name = "Bun__Clone__skipHoles"]
    pub safe fn skip_holes(array: JsLocal<'_, JSArray>, index: u32, end: u32) -> u32;
    /// How many elements are in the hash table.
    #[link_name = "Bun__Clone__sparseCount"]
    pub safe fn sparse_count(array: JsLocal<'_, JSArray>) -> u32;
    /// Of the elements in the hash table, from `first` on, in ascending order.
    #[link_name = "Bun__Clone__listSparseIndices"]
    pub safe fn list_sparse_indices(array: JsLocal<'_, JSArray>, first: u32, names: &mut Names);
    safe fn Bun__Clone__storage<'h>(
        array: JsLocal<'_, JSArray>,
        elements: &mut FfiSlice<'h, u64>,
    ) -> StorageTag;
    #[link_name = "Bun__Clone__mapEntries"]
    pub safe fn map_entries<'a>(heap: &JsHeap<'a>, map: JsLocal<'a, Map>) -> JsLocal<'a, Entries>;
    #[link_name = "Bun__Clone__setEntries"]
    pub safe fn set_entries<'a>(heap: &JsHeap<'a>, set: JsLocal<'a, Set>) -> JsLocal<'a, Entries>;
    safe fn Bun__Clone__nextEntry<'a>(
        heap: &JsHeap<'a>,
        entries: JsLocal<'a, Entries>,
        value: &mut Maybe<'a>,
    ) -> Maybe<'a>;
    safe fn Bun__Clone__upcomingEntries(
        heap: &JsHeap<'_>,
        entries: JsLocal<'_, Entries>,
        upcoming: &mut RawUpcoming,
    );
    fn Bun__Clone__moveToEntry(
        heap: &JsHeap<'_>,
        entries: JsLocal<'_, Entries>,
        storage: JSValue,
        entry: u32,
    );
}

const FIRST_OUT_OF_LINE_SLOT: i32 = 64;

/// The first slots of an object, which are in its cell. A cell keeps its size.
pub struct InlineSlots<'a, T> {
    object: JsLocal<'a, T>,
    count: u32,
}

impl<'a> InlineSlots<'a, FinalObject> {
    /// Those that are in use.
    #[inline]
    pub fn of(object: JsLocal<'a, FinalObject>) -> Self {
        let count = Bun__Clone__inlineSize(object);
        Self { object, count }
    }

    /// As [`slot`], unless JavaScript has changed the object since.
    #[inline]
    pub fn get(&self, slot: i32) -> Slot<'a> {
        if (slot as u32) < self.count {
            // SAFETY: it has been initialized, and the engine leaves nothing stale in a slot that it gives up.
            return unsafe { Bun__Clone__inlineSlot(self.object, slot as u32) };
        }
        self::slot(self.object, slot)
    }

    #[inline]
    pub fn range(&self) -> Range<i32> {
        0..self.count as i32
    }

    /// Whether the object has no others.
    #[inline]
    pub fn are_all(&self) -> bool {
        Bun__Clone__outOfLineSize(self.object) == 0
    }
}

impl<'a, 'h> InlineSlots<'a, Fresh<'h, FinalObject>> {
    /// All that it has room for.
    #[inline]
    pub fn of_fresh(object: JsLocal<'a, Fresh<'h, FinalObject>>) -> Self {
        let count = Bun__Clone__inlineCapacityOf(object.as_seen());
        Self { object, count }
    }

    /// Those outside of the cell are numbered as if they followed. Aborts if there is no such slot.
    #[inline]
    pub fn set(&self, heap: &JsHeap<'a>, number: u32, value: JsLocal<'a>) {
        if number < self.count {
            // SAFETY: it is in the cell, and what is fresh has no accessors.
            return unsafe { Bun__Clone__setInlineSlot(heap, self.object, number, value) };
        }
        let slot = FIRST_OUT_OF_LINE_SLOT + (number - self.count) as i32;
        set_slot(heap, self.object, slot, value);
    }
}

/// The enumerable properties that are no elements, for [`slot`].
#[inline]
pub fn list_slots<'a>(
    heap: &JsHeap<'a>,
    object: JsLocal<'a, FinalObject>,
    names: &mut Names,
) -> Range<usize> {
    names
        .added_by(|names| Bun__Clone__listSlots(heap, object, names))
        .1
}

/// The slot of a name is an index in `values`. `None` if it takes [`list_names`].
pub fn list_compiled_fields<'a>(
    heap: &JsHeap<'a>,
    object: JsLocal<'a, JSObject>,
    names: &mut Names,
    values: Roots<'_, Slot<'a>>,
) -> Option<Range<usize>> {
    let (mark, length) = (names.mark(), values.len());
    let (is_complete, added) = names.added_by(|names| {
        Bun__Clone__listCompiledFields(heap, object, names, values.0, length as i32)
    });
    if !is_complete {
        names.rewind(mark);
        values.truncate(length);
    }
    is_complete.then_some(added)
}

/// The enumerable own properties, but for the elements of an array.
pub fn list_names<'a>(
    cx: &mut JsScope<'a>,
    object: JsLocal<'a, JSObject>,
    names: &mut Names,
) -> JsResult<Range<usize>> {
    let global = cx.global();
    let (result, added) = names.added_by(|names| {
        call_false_is_throw(global, || Bun__Clone__listNames(global, object, names))
    });
    result.map(|()| added)
}

pub fn call_getter<'a>(
    cx: &mut JsScope<'a>,
    object: JsLocal<'a, JSObject>,
    accessor: Accessor<'a>,
) -> JsResult<JsLocal<'a>> {
    let global = cx.global();
    or_thrown(global, || Bun__Clone__callGetter(global, object, accessor))
}

pub fn get_own_property<'a>(
    cx: &mut JsScope<'a>,
    object: JsLocal<'a, JSObject>,
    names: &Names,
    name: &Name,
) -> JsResult<Option<JsLocal<'a>>> {
    let (global, atom) = (cx.global(), names.long(name).map(|it| &**it));
    or_absent(global, || {
        Bun__Clone__getOwnProperty(global, object, &names.text(name).into(), atom)
    })
}

/// `f` is `Send` so that it has nothing to change the array with.
#[inline]
pub fn with_elements<'a, R>(
    _: &JsHeap<'a>,
    array: JsLocal<'a, JSArray>,
    f: impl FnOnce(Elements<'_>) -> R + Send,
) -> Option<R> {
    let mut elements = FfiSlice::new(&[]);
    let result = f(match Bun__Clone__storage(array, &mut elements) {
        StorageTag::Other => return None,
        StorageTag::Int32 => Elements::Int32(elements.as_slice()),
        StorageTag::Double => Elements::Double(elements.as_slice()),
        StorageTag::Contiguous => Elements::Values(elements.as_slice()),
    });
    array.keep_alive();
    Some(result)
}

/// The key and, of a `Map`, the value.
#[inline]
pub fn next_entry<'a>(
    heap: &JsHeap<'a>,
    entries: JsLocal<'a, Entries>,
) -> Option<(JsLocal<'a>, Option<JsLocal<'a>>)> {
    let mut value = OrEmpty(JsLocal::from_raw(JSValue::ZERO));
    let key = Bun__Clone__nextEntry(heap, entries, &mut value).get()?;
    Some((key, value.get()))
}

#[repr(C)]
struct RawUpcoming {
    first: *const JSValue,
    first_entry: u32,
    count: u32,
    stride: u32,
    has_values: bool,
    deleted: JSValue,
    storage: JSValue,
}

/// What [`next_entry`] would return, for as long as that is quick to find. It goes on from there afterwards.
pub struct Upcoming<'h, 'a> {
    heap: &'h JsHeap<'a>,
    entries: JsLocal<'a, Entries>,
    raw: RawUpcoming,
    taken: u32,
}

#[inline]
pub fn upcoming_entries<'h, 'a>(
    heap: &'h JsHeap<'a>,
    entries: JsLocal<'a, Entries>,
) -> Upcoming<'h, 'a> {
    let mut raw = RawUpcoming {
        first: core::ptr::null(),
        first_entry: 0,
        count: 0,
        stride: 0,
        has_values: false,
        deleted: JSValue::ZERO,
        storage: JSValue::ZERO,
    };
    Bun__Clone__upcomingEntries(heap, entries, &mut raw);
    Upcoming {
        heap,
        entries,
        raw,
        taken: 0,
    }
}

impl<'a> Iterator for Upcoming<'_, 'a> {
    type Item = (JsLocal<'a>, Option<JsLocal<'a>>);

    #[inline]
    fn next(&mut self) -> Option<Self::Item> {
        while self.taken < self.raw.count {
            // SAFETY: `storage` has `count` entries from `first` on, and `drop` keeps it alive.
            let (key, value) = unsafe {
                let entry = (self.raw.first).add(self.taken as usize * self.raw.stride as usize);
                (*entry, *entry.add(1))
            };
            self.taken += 1;
            if key != self.raw.deleted {
                let value = self.raw.has_values.then(|| JsLocal::from_raw(value));
                return Some((JsLocal::from_raw(key), value));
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
        unsafe { Bun__Clone__moveToEntry(self.heap, self.entries, self.raw.storage, next) };
    }
}

// ───────────────────────────── creating objects ─────────────────────────────

unsafe extern "C" {
    /// With room for `property_count` properties.
    #[link_name = "Bun__Clone__createEmptyObject"]
    pub safe fn create_empty_object<'h, 'a>(
        heap: &'h JsHeap<'a>,
        property_count: usize,
    ) -> JsLocal<'a, Fresh<'h, FinalObject>>;
    safe fn Bun__Clone__putProperty(
        heap: &JsHeap<'_>,
        object: JsLocal<'_, Fresh<'_, JSObject>>,
        name: &RawText<'_>,
        guess: NameIs,
        value: JsLocal<'_>,
    ) -> bool;
    safe fn Bun__Clone__putPropertyNamedBy(
        heap: &JsHeap<'_>,
        object: JsLocal<'_, Fresh<'_, JSObject>>,
        name: JsLocal<'_, JSString>,
        value: JsLocal<'_>,
    ) -> bool;
    safe fn Bun__Clone__deleteProperty(
        heap: &JsHeap<'_>,
        object: JsLocal<'_, Fresh<'_, FinalObject>>,
        name: &RawText<'_>,
    ) -> bool;
    /// All properties are `undefined`.
    #[link_name = "Bun__Clone__createBlankObject"]
    pub safe fn create_blank_object<'h, 'a>(
        heap: &'h JsHeap<'a>,
        shape: Shape<'a>,
    ) -> JsLocal<'a, Fresh<'h, FinalObject>>;
    /// What [`create_empty_object`] starts from, unless that many properties make a dictionary.
    #[link_name = "Bun__Clone__emptyShape"]
    pub safe fn empty_shape<'a>(heap: &JsHeap<'a>, property_count: usize) -> OrEmpty<Shape<'a>>;
    safe fn Bun__Clone__existingShapeWith<'a>(
        heap: &JsHeap<'a>,
        shape: Shape<'a>,
        latin1_name: &FfiSlice<'_>,
    ) -> OrEmpty<Shape<'a>>;
    #[link_name = "Bun__Clone__shapeOf"]
    pub safe fn shape_of<'a>(object: JsLocal<'a, Fresh<'_, FinalObject>>) -> OrEmpty<Shape<'a>>;
    #[link_name = "Bun__Clone__shapeLength"]
    pub safe fn shape_length(shape: Shape<'_>) -> usize;
    safe fn Bun__Clone__inlineCapacity(shape: Shape<'_>) -> usize;
    fn Bun__Clone__createObject<'h, 'a>(
        heap: &'h JsHeap<'a>,
        shape: Shape<'a>,
        values: &FfiSlice<'_, JSValue>,
        count: usize,
    ) -> JsLocal<'a, Fresh<'h, FinalObject>>;
    safe fn Bun__Clone__tryStartDictionary(property_count: usize) -> Option<Dictionary>;
    fn Bun__Clone__tryAddToDictionary(
        heap: &JsHeap<'_>,
        dictionary: &RawDictionary,
        name: &RawText<'_>,
    ) -> bool;
    fn Bun__Clone__createObjectOfDictionary<'h, 'a>(
        heap: &'h JsHeap<'a>,
        dictionary: &RawDictionary,
        values: &FfiSlice<'_, JSValue>,
    ) -> JsLocal<'a, Fresh<'h, FinalObject>>;
    safe fn Bun__Clone__shapeOfDictionary<'a>(
        heap: &JsHeap<'a>,
        dictionary: &RawDictionary,
    ) -> Shape<'a>;
    fn Bun__Clone__deleteDictionary(dictionary: *mut RawDictionary);
    safe fn Bun__Clone__createArray(
        heap: &JsHeap<'_>,
        length: u32,
        like_first_element: JSValue,
        is_sparse: bool,
    ) -> JSValue;
    safe fn Bun__Clone__tryPutInContiguousStorage(
        heap: &JsHeap<'_>,
        array: JsLocal<'_, Fresh<'_, JSArray>>,
        index: u32,
        value: JsLocal<'_>,
    ) -> bool;
    safe fn Bun__Clone__tryPutInInt32Storage(
        array: JsLocal<'_, Fresh<'_, JSArray>>,
        index: u32,
        value: i32,
    ) -> bool;
    safe fn Bun__Clone__tryPutInDoubleStorage(
        array: JsLocal<'_, Fresh<'_, JSArray>>,
        index: u32,
        value: f64,
    ) -> bool;
    safe fn Bun__Clone__putElement(
        heap: &JsHeap<'_>,
        array: JsLocal<'_, Fresh<'_, JSArray>>,
        index: u32,
        value: JsLocal<'_>,
    ) -> bool;
    safe fn Bun__Clone__tryCreateInt32Array<'h, 'a>(
        heap: &'h JsHeap<'a>,
        numbers: &Input<'_>,
    ) -> Maybe<'a, Fresh<'h, JSArray>>;
    safe fn Bun__Clone__tryCreateDoubleArray<'h, 'a>(
        heap: &'h JsHeap<'a>,
        numbers: &Input<'_>,
    ) -> Maybe<'a, Fresh<'h, JSArray>>;
    safe fn Bun__Clone__tryCreateArrayOfImmediates<'h, 'a>(
        heap: &'h JsHeap<'a>,
        values: &Input<'_>,
    ) -> Maybe<'a, Fresh<'h, JSArray>>;
    #[link_name = "Bun__Clone__createMap"]
    pub safe fn create_map<'h, 'a>(heap: &'h JsHeap<'a>) -> JsLocal<'a, Fresh<'h, Map>>;
    #[link_name = "Bun__Clone__createSet"]
    pub safe fn create_set<'h, 'a>(heap: &'h JsHeap<'a>) -> JsLocal<'a, Fresh<'h, Set>>;
    fn Bun__Clone__addToMap(
        heap: &JsHeap<'_>,
        map: JsLocal<'_, Fresh<'_, Map>>,
        keys_and_values: &FfiSlice<'_, JSValue>,
    ) -> bool;
    fn Bun__Clone__addToSet(
        heap: &JsHeap<'_>,
        set: JsLocal<'_, Fresh<'_, Set>>,
        keys: &FfiSlice<'_, JSValue>,
    ) -> bool;
}

/// Whether a name is worth a place in the cache of identifiers.
#[repr(u8)]
#[derive(Clone, Copy)]
pub enum NameIs {
    Common,
    Rare,
}

#[inline]
pub fn put_property<'a>(
    heap: &JsHeap<'a>,
    object: JsLocal<'a, Fresh<'_, JSObject>>,
    name: Text<'_>,
    guess: NameIs,
    value: JsLocal<'a>,
) -> JsResult<()> {
    call_false_is_throw(heap.global_object(), || {
        Bun__Clone__putProperty(heap, object, &name.into(), guess, value)
    })
}

/// As [`put_property`], for a long name that comes often.
pub fn put_property_named_by<'a>(
    heap: &JsHeap<'a>,
    object: JsLocal<'a, Fresh<'_, JSObject>>,
    name: JsLocal<'a, JSString>,
    value: JsLocal<'a>,
) -> JsResult<()> {
    call_false_is_throw(heap.global_object(), || {
        Bun__Clone__putPropertyNamedBy(heap, object, name, value)
    })
}

pub fn delete_property<'a>(
    heap: &JsHeap<'a>,
    object: JsLocal<'a, Fresh<'_, FinalObject>>,
    name: Text<'_>,
) -> JsResult<()> {
    call_false_is_throw(heap.global_object(), || {
        Bun__Clone__deleteProperty(heap, object, &name.into())
    })
}

/// `shape` and one more property, if an object has had that shape.
#[inline]
pub fn existing_shape_with<'a>(
    heap: &JsHeap<'a>,
    shape: Shape<'a>,
    latin1_name: &[u8],
) -> Option<Shape<'a>> {
    Bun__Clone__existingShapeWith(heap, shape, &latin1_name.into()).get()
}

/// Takes the values from `start` on. Aborts unless they are [`shape_length`] values.
#[inline]
pub fn create_object<'h, 'a>(
    heap: &'h JsHeap<'a>,
    shape: Shape<'a>,
    values: Values<'_, 'a>,
    start: usize,
) -> JsLocal<'a, Fresh<'h, FinalObject>> {
    let count = values.len() - start;
    for _ in count..Bun__Clone__inlineCapacity(shape) {
        values.0.0.push(JSValue::ZERO);
    }
    // SAFETY: the first `count` are values that script may see.
    let object =
        unsafe { Bun__Clone__createObject(heap, shape, &values.0.0.starting_at(start), count) };
    values.truncate(start);
    object
}

bun_opaque::opaque_handle! {
    pub struct RawDictionary;
}

bun_opaque::owned_handle! {
    /// The names for an object with too many properties to share its structure.
    pub Dictionary(RawDictionary) => Bun__Clone__deleteDictionary;
}

impl Dictionary {
    /// `None` unless that many properties make a dictionary.
    pub fn try_new(property_count: usize) -> Option<Self> {
        Bun__Clone__tryStartDictionary(property_count)
    }

    /// False if `name` is that of an element, comes twice or has no room.
    #[inline]
    pub fn try_add(&mut self, heap: &JsHeap<'_>, name: Text<'_>) -> bool {
        // SAFETY: it is borrowed mutably.
        unsafe { Bun__Clone__tryAddToDictionary(heap, self, &name.into()) }
    }

    /// As [`create_object`]. Aborts unless there is a name for each value.
    pub fn create_object<'h, 'a>(
        self,
        heap: &'h JsHeap<'a>,
        values: Values<'_, 'a>,
        start: usize,
    ) -> JsLocal<'a, Fresh<'h, FinalObject>> {
        // SAFETY: they are values that script may see.
        let object = unsafe {
            Bun__Clone__createObjectOfDictionary(heap, &self, &values.0.0.starting_at(start))
        };
        values.truncate(start);
        object
    }

    /// For many objects. Aborts if there are too few names for a dictionary.
    pub fn into_shape<'a>(self, heap: &JsHeap<'a>) -> Shape<'a> {
        Bun__Clone__shapeOfDictionary(heap, &self)
    }
}

#[derive(Clone, Copy)]
pub enum Storage<'a> {
    Undecided,
    /// What suits an array that starts with such a value.
    For(JsLocal<'a>),
    /// Takes no memory for holes.
    Sparse,
}

/// All holes.
#[inline]
pub fn create_array<'h, 'a>(
    heap: &'h JsHeap<'a>,
    length: u32,
    storage: Storage<'a>,
) -> JsResult<JsLocal<'a, Fresh<'h, JSArray>>> {
    let like = match storage {
        Storage::For(value) => value.0,
        Storage::Undecided | Storage::Sparse => JSValue::ZERO,
    };
    or_thrown(heap.global_object(), || {
        Bun__Clone__createArray(heap, length, like, matches!(storage, Storage::Sparse))
    })
}

/// Aborts if `index` is `u32::MAX`, which is no array index.
#[inline]
pub fn put_element<'a>(
    heap: &JsHeap<'a>,
    array: JsLocal<'a, Fresh<'_, JSArray>>,
    index: u32,
    value: JsLocal<'a>,
) -> JsResult<()> {
    if Bun__Clone__tryPutInContiguousStorage(heap, array, index, value) {
        return Ok(());
    }
    put_element_in_other_storage(heap, array, index, value)
}

fn put_element_in_other_storage<'a>(
    heap: &JsHeap<'a>,
    array: JsLocal<'a, Fresh<'_, JSArray>>,
    index: u32,
    value: JsLocal<'a>,
) -> JsResult<()> {
    if (value.0.is_int32() && try_put_int32(array, index, value.0.as_int32()))
        || (value.0.is_double() && try_put_double(array, index, value.0.as_double()))
    {
        return Ok(());
    }
    call_false_is_throw(heap.global_object(), || {
        Bun__Clone__putElement(heap, array, index, value)
    })
}

/// False unless `array` has a storage for numbers, and `index` is below its length.
#[inline]
pub fn try_put_int32(array: JsLocal<'_, Fresh<'_, JSArray>>, index: u32, value: i32) -> bool {
    Bun__Clone__tryPutInInt32Storage(array, index, value)
        || Bun__Clone__tryPutInDoubleStorage(array, index, value.into())
}

/// As [`try_put_int32`], if that storage suits `value`.
#[inline]
pub fn try_put_double(array: JsLocal<'_, Fresh<'_, JSArray>>, index: u32, value: f64) -> bool {
    Bun__Clone__tryPutInDoubleStorage(array, index, value)
        || (f64::from(value as i32).to_bits() == value.to_bits()
            && Bun__Clone__tryPutInInt32Storage(array, index, value as i32))
}

/// `None` if there is no memory, or if the arrays of this realm have no such storage.
#[inline]
pub fn try_create_int32_array<'h, 'a>(
    heap: &'h JsHeap<'a>,
    numbers: Input<'_>,
) -> Option<JsLocal<'a, Fresh<'h, JSArray>>> {
    Bun__Clone__tryCreateInt32Array(heap, &numbers).get()
}

/// As [`try_create_int32_array`]. A NaN is a hole.
#[inline]
pub fn try_create_double_array<'h, 'a>(
    heap: &'h JsHeap<'a>,
    numbers: Input<'_>,
) -> Option<JsLocal<'a, Fresh<'h, JSArray>>> {
    Bun__Clone__tryCreateDoubleArray(heap, &numbers).get()
}

/// As [`try_create_int32_array`], of [`Elements::Values`]. What would be a cell becomes `undefined`.
#[inline]
pub fn try_create_array_of_immediates<'h, 'a>(
    heap: &'h JsHeap<'a>,
    values: Input<'_>,
) -> Option<JsLocal<'a, Fresh<'h, JSArray>>> {
    Bun__Clone__tryCreateArrayOfImmediates(heap, &values).get()
}

/// Takes the keys and values from `start` on.
pub fn add_to_map<'a>(
    heap: &JsHeap<'a>,
    map: JsLocal<'a, Fresh<'_, Map>>,
    values: Values<'_, 'a>,
    start: usize,
) -> JsResult<()> {
    // SAFETY: they are values that script may see, and the collector knows of them.
    let add = || unsafe { Bun__Clone__addToMap(heap, map, &values.0.0.starting_at(start)) };
    let result = call_false_is_throw(heap.global_object(), add);
    values.truncate(start);
    result
}

/// Takes the keys from `start` on.
pub fn add_to_set<'a>(
    heap: &JsHeap<'a>,
    set: JsLocal<'a, Fresh<'_, Set>>,
    values: Values<'_, 'a>,
    start: usize,
) -> JsResult<()> {
    // SAFETY: as in `add_to_map`.
    let add = || unsafe { Bun__Clone__addToSet(heap, set, &values.0.0.starting_at(start)) };
    let result = call_false_is_throw(heap.global_object(), add);
    values.truncate(start);
    result
}

// ───────────────────────────── copying within a realm ─────────────────────────────

// A copy starts with the values of its source. None is made of an object with accessors.
unsafe extern "C" {
    /// The structure of `source`, if a copy can have it.
    #[link_name = "Bun__Clone__shapeForCopy"]
    pub safe fn shape_for_copy<'a>(
        heap: &JsHeap<'a>,
        source: JsLocal<'a, FinalObject>,
    ) -> OrEmpty<Shape<'a>>;
    /// If `shape` is the structure of `source`.
    #[link_name = "Bun__Clone__tryCopyObject"]
    pub safe fn try_copy_object<'h, 'a>(
        heap: &'h JsHeap<'a>,
        source: JsLocal<'a, FinalObject>,
        shape: Shape<'a>,
    ) -> Maybe<'a, Fresh<'h, FinalObject>>;
    /// One by one, of a final or a compiled object.
    #[link_name = "Bun__Clone__tryCopyProperties"]
    pub safe fn try_copy_properties<'h, 'a>(
        heap: &'h JsHeap<'a>,
        source: JsLocal<'a, JSObject>,
    ) -> Maybe<'a, Fresh<'h, FinalObject>>;
    /// Slot by slot, if every slot of `source` has an enumerable property, in order, and `shape` has as many.
    #[link_name = "Bun__Clone__tryCopySlots"]
    pub safe fn try_copy_slots<'h, 'a>(
        heap: &'h JsHeap<'a>,
        source: JsLocal<'a, FinalObject>,
        shape: Shape<'a>,
    ) -> Maybe<'a, Fresh<'h, FinalObject>>;
    safe fn Bun__Clone__outOfLineSize(object: JsLocal<'_, FinalObject>) -> u32;
    /// Aborts if there is no such slot.
    #[link_name = "Bun__Clone__setSlot"]
    pub safe fn set_slot<'a>(
        heap: &JsHeap<'a>,
        copy: JsLocal<'a, Fresh<'_, FinalObject>>,
        slot: i32,
        value: JsLocal<'a>,
    );
    #[link_name = "Bun__Clone__tryCopyArray"]
    pub safe fn try_copy_array<'h, 'a>(
        heap: &'h JsHeap<'a>,
        source: JsLocal<'a, JSArray>,
    ) -> Maybe<'a, Fresh<'h, JSArray>>;
    /// And nothing else, by the kind of its storage.
    #[link_name = "Bun__Clone__holdsNumbers"]
    pub safe fn holds_numbers(array: JsLocal<'_, JSArray>) -> bool;
    #[link_name = "Bun__Clone__canHoldCells"]
    pub safe fn can_hold_cells(array: JsLocal<'_, Fresh<'_, JSArray>>) -> bool;
    #[link_name = "Bun__Clone__copyRegExp"]
    pub safe fn copy_reg_exp<'a>(heap: &JsHeap<'a>, source: JsLocal<'a, RegExp>) -> JsLocal<'a>;
    #[link_name = "Bun__Clone__tryCopyBuffer"]
    pub safe fn try_copy_buffer<'a>(
        heap: &JsHeap<'a>,
        source: JsLocal<'a, Buffer>,
    ) -> Maybe<'a, Buffer>;
    safe fn Bun__Clone__copyTypedArray(heap: &JsHeap<'_>, source: JsLocal<'_, View>) -> JSValue;
}

/// Those that are no [`InlineSlots`].
#[inline]
pub fn out_of_line_slots(copy: JsLocal<'_, Fresh<'_, FinalObject>>) -> Range<i32> {
    FIRST_OUT_OF_LINE_SLOT
        ..FIRST_OUT_OF_LINE_SLOT + Bun__Clone__outOfLineSize(copy.as_seen()) as i32
}

/// Without an `ArrayBuffer`. Aborts if `source` is a `DataView`, or if its buffer can change its length.
#[inline]
pub fn copy_typed_array<'a>(
    heap: &JsHeap<'a>,
    source: JsLocal<'a, View>,
) -> JsResult<JsLocal<'a, View>> {
    or_thrown(heap.global_object(), || {
        Bun__Clone__copyTypedArray(heap, source)
    })
}

// ───────────────────────────── dates, boxes, regular expressions, errors, big integers ─────────────────────────────

/// `JSC::ErrorType`.
#[repr(u8)]
#[derive(Clone, Copy)]
pub enum ErrorType {
    Error,
    EvalError,
    RangeError,
    ReferenceError,
    SyntaxError,
    TypeError,
    URIError,
}

#[repr(u8)]
#[derive(Clone, Copy)]
pub enum ErrorField {
    Name,
    Message,
    Line,
    Column,
    SourceUrl,
    Stack,
}

pub struct ErrorParts<'a> {
    pub kind: ErrorType,
    pub message: Option<JsLocal<'a, JSString>>,
    pub line: u32,
    pub column: u32,
    pub source_url: Option<JsLocal<'a, JSString>>,
    pub stack: Option<JsLocal<'a, JSString>>,
}

unsafe extern "C" {
    #[link_name = "Bun__Clone__dateValue"]
    pub safe fn date_value(date: JsLocal<'_, Date>) -> f64;
    #[link_name = "Bun__Clone__createDate"]
    pub safe fn create_date<'a>(heap: &JsHeap<'a>, value: f64) -> JsLocal<'a>;
    #[link_name = "Bun__Clone__unbox"]
    pub safe fn unbox<'a>(object: JsLocal<'a, Boxed>) -> JsLocal<'a, Primitive>;
    safe fn Bun__Clone__box(heap: &JsHeap<'_>, value: JsLocal<'_, Primitive>) -> JSValue;
    safe fn Bun__Clone__regExpParts(
        object: JsLocal<'_, RegExp>,
        pattern: &mut bun_core::String,
        flags: &mut [u8; 16],
    ) -> usize;
    #[link_name = "Bun__Clone__tryCreateRegExp"]
    pub safe fn try_create_reg_exp<'a>(
        heap: &JsHeap<'a>,
        pattern: JsLocal<'a, JSString>,
        flags: JsLocal<'a, JSString>,
    ) -> Maybe<'a>;
    safe fn Bun__Clone__getErrorField(
        global: &JSGlobalObject,
        error: JsLocal<'_, Error>,
        field: ErrorField,
    ) -> JSValue;
    safe fn Bun__Clone__getOwnErrorData<'a>(
        global: &JSGlobalObject,
        error: JsLocal<'a, Error>,
        field: ErrorField,
    ) -> Maybe<'a>;
    safe fn Bun__Clone__materializeError(global: &JSGlobalObject, error: JsLocal<'_, Error>);
    safe fn Bun__Clone__createError<'a>(
        heap: &JsHeap<'a>,
        kind: ErrorType,
        message: Maybe<'a, JSString>,
        line: u32,
        column: u32,
        source_url: Maybe<'a, JSString>,
        stack: Maybe<'a, JSString>,
    ) -> JsLocal<'a>;
    safe fn Bun__Clone__domExceptionParts(
        exception: JsLocal<'_, DomException>,
        message: &mut bun_core::String,
        name: &mut bun_core::String,
    );
    safe fn Bun__Clone__copyDOMException(
        heap: &JsHeap<'_>,
        source: JsLocal<'_, DomException>,
    ) -> JSValue;
    safe fn Bun__Clone__createDOMException(
        heap: &JsHeap<'_>,
        message: JsLocal<'_, JSString>,
        name: JsLocal<'_, JSString>,
    ) -> JSValue;
    #[link_name = "Bun__Clone__bigIntSign"]
    pub safe fn big_int_sign(value: JsLocal<'_, BigInt>) -> bool;
    #[link_name = "Bun__Clone__bigIntLength"]
    pub safe fn big_int_length(value: JsLocal<'_, BigInt>) -> u32;
    /// Aborts unless `index` is below [`big_int_length`].
    #[link_name = "Bun__Clone__bigIntDigit"]
    pub safe fn big_int_digit(value: JsLocal<'_, BigInt>, index: u32) -> u64;
    safe fn Bun__Clone__tryCreateBigInt<'a>(
        heap: &JsHeap<'a>,
        sign: bool,
        digits: &Input<'_>,
    ) -> Maybe<'a, BigInt>;
}

pub fn create_box<'a>(heap: &JsHeap<'a>, value: JsLocal<'a, Primitive>) -> JsResult<JsLocal<'a>> {
    or_thrown(heap.global_object(), || Bun__Clone__box(heap, value))
}

/// Calls `f` with the pattern and the flags.
pub fn with_reg_exp_parts<R>(
    object: JsLocal<'_, RegExp>,
    f: impl FnOnce(bun_core::String, &[u8]) -> R,
) -> R {
    let mut pattern = bun_core::String::EMPTY;
    let mut flags = [0; 16];
    let length = Bun__Clone__regExpParts(object, &mut pattern, &mut flags);
    f(pattern, &flags[..length])
}

pub fn get_error_field<'a>(
    cx: &mut JsScope<'a>,
    error: JsLocal<'a, Error>,
    field: ErrorField,
) -> JsResult<JsLocal<'a>> {
    let global = cx.global();
    or_thrown(global, || Bun__Clone__getErrorField(global, error, field))
}

/// The value of an own data property.
pub fn get_own_error_data<'a>(
    cx: &mut JsScope<'a>,
    error: JsLocal<'a, Error>,
    field: ErrorField,
) -> JsResult<Option<JsLocal<'a>>> {
    let global = cx.global();
    or_absent(global, || Bun__Clone__getOwnErrorData(global, error, field))
}

/// Computes `stack`, `line`, `column` and `sourceURL`, which calls `Error.prepareStackTrace`.
pub fn materialize_error<'a>(cx: &mut JsScope<'a>, error: JsLocal<'a, Error>) -> JsResult<()> {
    let global = cx.global();
    call_check_slow(global, || Bun__Clone__materializeError(global, error))
}

pub fn create_error<'a>(heap: &JsHeap<'a>, parts: &ErrorParts<'a>) -> JsLocal<'a> {
    let or_empty = |it: Option<_>| OrEmpty(it.unwrap_or_else(|| JsLocal::from_raw(JSValue::ZERO)));
    Bun__Clone__createError(
        heap,
        parts.kind,
        or_empty(parts.message),
        parts.line,
        parts.column,
        or_empty(parts.source_url),
        or_empty(parts.stack),
    )
}

/// The message and the name.
pub fn dom_exception_parts(exception: JsLocal<'_, DomException>) -> [bun_core::String; 2] {
    let [mut message, mut name] = [bun_core::String::EMPTY; 2];
    Bun__Clone__domExceptionParts(exception, &mut message, &mut name);
    [message, name]
}

pub fn copy_dom_exception<'a>(
    heap: &JsHeap<'a>,
    source: JsLocal<'a, DomException>,
) -> JsResult<JsLocal<'a>> {
    or_thrown(heap.global_object(), || {
        Bun__Clone__copyDOMException(heap, source)
    })
}

pub fn create_dom_exception<'a>(
    heap: &JsHeap<'a>,
    message: JsLocal<'a, JSString>,
    name: JsLocal<'a, JSString>,
) -> JsResult<JsLocal<'a>> {
    or_thrown(heap.global_object(), || {
        Bun__Clone__createDOMException(heap, message, name)
    })
}

pub fn try_create_big_int<'a>(
    heap: &JsHeap<'a>,
    sign: bool,
    digits: Input<'_>,
) -> Option<JsLocal<'a, BigInt>> {
    Bun__Clone__tryCreateBigInt(heap, sign, &digits).get()
}

// ───────────────────────────── ArrayBuffers and their views ─────────────────────────────

#[repr(C)]
#[derive(Default)]
pub struct BufferFacts {
    pub byte_length: u64,
    pub max_byte_length: u64,
    pub is_detached: bool,
    pub is_shared: bool,
    pub is_resizable: bool,
    pub is_wasm_memory: bool,
}

#[repr(C)]
#[derive(Default)]
pub struct ViewFacts {
    pub byte_offset: u64,
    pub byte_length: u64,
    pub is_out_of_bounds: bool,
    pub is_auto_length: bool,
    /// A typed array gets its `ArrayBuffer` when something asks for it.
    pub has_buffer: bool,
}

/// The `JSType` of a typed array or of a `DataView`.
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
    pub fn of(view: JsLocal<'_, View>) -> Self {
        Self(view.0.js_type())
    }

    #[inline]
    pub fn element_size(self) -> u64 {
        Bun__Clone__elementSize(self)
    }

    #[inline]
    pub fn is_data_view(self) -> bool {
        self.0 == JSType::DataView
    }
}

bun_opaque::opaque_handle! {
    pub struct RawContents;
    pub struct RawModule;
    pub struct RawSharedMemory;
}

bun_opaque::owned_handle! {
    /// The memory of an `ArrayBuffer`, between two owners.
    pub Contents(RawContents) => Bun__Clone__deleteContents;
    pub Module(RawModule) => Bun__Clone__derefWasmModule;
    pub SharedMemory(RawSharedMemory) => Bun__Clone__derefWasmMemory;
}

// SAFETY: `JSC::ArrayBufferContents` belongs to no VM, and what takes a `&RawContents` only reads it.
unsafe impl Send for Contents {}
// SAFETY: as above.
unsafe impl Sync for Contents {}
// SAFETY: `JSC::Wasm::Module` is `ThreadSafeRefCounted`, and made to be used from many threads.
unsafe impl Send for Module {}
// SAFETY: as above.
unsafe impl Sync for Module {}
// SAFETY: so is `JSC::SharedArrayBufferContents`.
unsafe impl Send for SharedMemory {}
// SAFETY: as above.
unsafe impl Sync for SharedMemory {}

unsafe extern "C" {
    safe fn Bun__Clone__elementSize(kind: ViewType) -> u64;
    safe fn Bun__Clone__bufferFacts(buffer: JsLocal<'_, Buffer>, facts: &mut BufferFacts);
    safe fn Bun__Clone__viewFacts(view: JsLocal<'_, View>, facts: &mut ViewFacts);
    safe fn Bun__Clone__bufferOf(heap: &JsHeap<'_>, view: JsLocal<'_, View>) -> JSValue;
    fn Bun__Clone__copyBytes(
        source: JsLocal<'_, BufferOrView>,
        destination: *mut u8,
        capacity: usize,
    ) -> usize;
    #[link_name = "Bun__Clone__tryCopyContents"]
    pub safe fn try_copy_contents(source: JsLocal<'_, BufferOrView>) -> Option<Contents>;
    #[link_name = "Bun__Clone__tryShareContents"]
    pub safe fn try_share_contents(buffer: JsLocal<'_, Buffer>) -> Option<Contents>;
    safe fn Bun__Clone__tryTransferContents(
        global: &JSGlobalObject,
        buffer: JsLocal<'_, Buffer>,
    ) -> Option<Contents>;
    /// The same memory if it is shared, a copy if not.
    #[link_name = "Bun__Clone__tryCloneContents"]
    pub safe fn try_clone_contents(contents: &RawContents) -> Option<Contents>;
    #[link_name = "Bun__Clone__contentsLength"]
    pub safe fn contents_length(contents: &RawContents) -> usize;
    fn Bun__Clone__deleteContents(contents: *mut RawContents);
    safe fn Bun__Clone__tryCreateBuffer<'a>(
        heap: &JsHeap<'a>,
        contents: &Input<'_>,
    ) -> Maybe<'a, Buffer>;
    safe fn Bun__Clone__tryCreateResizableBuffer<'a>(
        heap: &JsHeap<'a>,
        contents: &Input<'_>,
        max_byte_length: u64,
    ) -> Maybe<'a, Buffer>;
    #[link_name = "Bun__Clone__tryAdoptContents"]
    pub safe fn try_adopt_contents<'a>(heap: &JsHeap<'a>, contents: Contents) -> Maybe<'a, Buffer>;
    safe fn Bun__Clone__createView(
        heap: &JsHeap<'_>,
        kind: ViewType,
        buffer: JsLocal<'_, Buffer>,
        byte_offset: u64,
        length: Option<&u64>,
    ) -> JSValue;
    safe fn Bun__Clone__createViewOfContents(
        heap: &JsHeap<'_>,
        kind: ViewType,
        contents: Contents,
        byte_offset: u64,
        length: Option<&u64>,
    ) -> JSValue;
    safe fn Bun__Clone__createTypedArray(
        heap: &JsHeap<'_>,
        kind: ViewType,
        contents: &Input<'_>,
    ) -> JSValue;

    #[link_name = "Bun__Clone__refWasmModule"]
    pub safe fn ref_wasm_module(module: JsLocal<'_, WasmModule>) -> Module;
    fn Bun__Clone__derefWasmModule(module: *mut RawModule);
    #[link_name = "Bun__Clone__createWasmModule"]
    pub safe fn create_wasm_module<'a>(heap: &JsHeap<'a>, module: &RawModule) -> JsLocal<'a>;
    #[link_name = "Bun__Clone__isSharedWasmMemory"]
    pub safe fn is_shared_wasm_memory(memory: JsLocal<'_, WasmMemory>) -> bool;
    /// `None` for a memory with a maximum of zero.
    #[link_name = "Bun__Clone__refWasmMemory"]
    pub safe fn ref_wasm_memory(memory: JsLocal<'_, WasmMemory>) -> Option<SharedMemory>;
    fn Bun__Clone__derefWasmMemory(memory: *mut RawSharedMemory);
    #[link_name = "Bun__Clone__wasmMemoryLength"]
    pub safe fn wasm_memory_length(memory: &RawSharedMemory) -> usize;
    #[link_name = "Bun__Clone__tryCreateWasmMemory"]
    pub safe fn try_create_wasm_memory<'a>(
        heap: &JsHeap<'a>,
        memory: Option<&RawSharedMemory>,
    ) -> Maybe<'a>;
}

#[inline]
pub fn buffer_facts(buffer: JsLocal<'_, Buffer>) -> BufferFacts {
    let mut facts = BufferFacts::default();
    Bun__Clone__bufferFacts(buffer, &mut facts);
    facts
}

#[inline]
pub fn view_facts(view: JsLocal<'_, View>) -> ViewFacts {
    let mut facts = ViewFacts::default();
    Bun__Clone__viewFacts(view, &mut facts);
    facts
}

#[inline]
pub fn buffer_of<'a>(heap: &JsHeap<'a>, view: JsLocal<'a, View>) -> JsResult<JsLocal<'a, Buffer>> {
    or_thrown(heap.global_object(), || Bun__Clone__bufferOf(heap, view))
}

/// As many of the bytes as fit. Returns how many.
#[inline]
pub fn copy_bytes(source: JsLocal<'_, BufferOrView>, to: &mut [u8]) -> usize {
    // SAFETY: C++ writes `to.len()` bytes at most.
    unsafe { Bun__Clone__copyBytes(source, to.as_mut_ptr(), to.len()) }
}

/// As many of the bytes as `to` has room for, and `max` at most.
#[inline]
pub fn append_bytes(source: JsLocal<'_, BufferOrView>, to: &mut Vec<u8>, max: usize) {
    let spare = to.spare_capacity_mut();
    let room = max.min(spare.len());
    // SAFETY: C++ writes `room` bytes at most, and returns how many.
    unsafe {
        let written = Bun__Clone__copyBytes(source, spare.as_mut_ptr().cast(), room);
        to.set_len(to.len() + written);
    }
}

/// Detaches `buffer`, or copies it if native code has pinned it.
pub fn try_transfer_contents<'a>(
    cx: &mut JsScope<'a>,
    buffer: JsLocal<'a, Buffer>,
) -> Option<Contents> {
    Bun__Clone__tryTransferContents(cx.global(), buffer)
}

#[inline]
pub fn try_create_buffer<'a>(
    heap: &JsHeap<'a>,
    contents: Input<'_>,
) -> Option<JsLocal<'a, Buffer>> {
    Bun__Clone__tryCreateBuffer(heap, &contents).get()
}

pub fn try_create_resizable_buffer<'a>(
    heap: &JsHeap<'a>,
    contents: Input<'_>,
    max_byte_length: u64,
) -> Option<JsLocal<'a, Buffer>> {
    Bun__Clone__tryCreateResizableBuffer(heap, &contents, max_byte_length).get()
}

/// `null` if that is no part of `buffer`. Aborts without a `length` unless `buffer` can change its length.
#[inline]
pub fn create_view<'a>(
    heap: &JsHeap<'a>,
    kind: ViewType,
    buffer: JsLocal<'a, Buffer>,
    byte_offset: u64,
    length: Option<u64>,
) -> JsResult<JsLocal<'a>> {
    or_thrown(heap.global_object(), || {
        Bun__Clone__createView(heap, kind, buffer, byte_offset, length.as_ref())
    })
}

/// As [`create_view`]. The object for its buffer is created when something asks for it.
pub fn create_view_of_contents<'a>(
    heap: &JsHeap<'a>,
    kind: ViewType,
    contents: Contents,
    byte_offset: u64,
    length: Option<u64>,
) -> JsResult<JsLocal<'a>> {
    or_thrown(heap.global_object(), || {
        Bun__Clone__createViewOfContents(heap, kind, contents, byte_offset, length.as_ref())
    })
}

/// Without an `ArrayBuffer`. Aborts if `kind` is that of a `DataView`.
#[inline]
pub fn create_typed_array<'a>(
    heap: &JsHeap<'a>,
    kind: ViewType,
    contents: Input<'_>,
) -> JsResult<JsLocal<'a>> {
    or_thrown(heap.global_object(), || {
        Bun__Clone__createTypedArray(heap, kind, &contents)
    })
}

// ───────────────────────────── transfer lists ─────────────────────────────

bun_opaque::opaque_handle! {
    /// `Vector<JSC::Strong<JSC::JSObject>>`.
    pub struct TransferList;
    /// `Vector<RefPtr<MessagePort>>`.
    pub struct Ports;
}

unsafe extern "C" {
    #[link_name = "Bun__Clone__transferable"]
    pub safe fn transferable<'a>(
        heap: &JsHeap<'a>,
        list: &TransferList,
        index: usize,
    ) -> Maybe<'a, JSObject>;
    #[link_name = "Bun__Clone__isPortGone"]
    pub safe fn is_port_gone(port: JsLocal<'_, Port>) -> bool;
    #[link_name = "Bun__Clone__addPort"]
    pub safe fn add_port(ports: &mut Ports, port: JsLocal<'_, Port>);
    safe fn Bun__Clone__port<'a>(heap: &JsHeap<'a>, ports: &Ports, index: usize) -> Maybe<'a>;
}

pub fn port<'a>(heap: &JsHeap<'a>, ports: &Ports, index: usize) -> JsResult<Option<JsLocal<'a>>> {
    or_absent(heap.global_object(), || {
        Bun__Clone__port(heap, ports, index)
    })
}

// ───────────────────────────── certificates and keys ─────────────────────────────

#[derive(Default)]
pub struct Parts {
    pub list: Vec<Box<[u8]>>,
    /// There was no memory for one.
    is_incomplete: bool,
}

impl Parts {
    fn from(export: impl FnOnce(&mut Self) -> bool) -> Option<Self> {
        let mut parts = Self::default();
        (export(&mut parts) && !parts.is_incomplete).then_some(parts)
    }
}

impl Drop for Parts {
    fn drop(&mut self) {
        self.list.drain(..).for_each(bun_alloc::free_sensitive);
    }
}

// HOST_EXPORT(Bun__CloneParts__push, c)
pub fn push_part(parts: &mut bun_jsc::bindgen::clone::Parts, part: &[u8]) {
    match Input::from(part).try_to_vec() {
        Some(copy) => parts.list.push(copy.into()),
        None => parts.is_incomplete = true,
    }
}

/// `WebCore::CryptoKeyType`.
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum KeyType {
    Public,
    Private,
    Secret,
}

/// `WebCore::CryptoKeyClass`.
#[repr(i32)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum KeyClass {
    Aes,
    Akp,
    Ec,
    Hmac,
    Okp,
    Rsa,
    Raw,
}

/// `WebCore::CryptoAlgorithmIdentifier`.
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Algorithm {
    None,
    RsaesPkcs1V15,
    RsassaPkcs1V15,
    RsaPss,
    RsaOaep,
    Ecdsa,
    Ecdh,
    AesCtr,
    AesCbc,
    AesGcm,
    AesCfb,
    AesKw,
    Hmac,
    Sha1,
    Sha224,
    Sha256,
    Sha384,
    Sha512,
    Sha3_256,
    Sha3_384,
    Sha3_512,
    Hkdf,
    Pbkdf2,
    Ed25519,
    X25519,
    ChaCha20Poly1305,
    MlDsa44,
    MlDsa65,
    MlDsa87,
    MlKem768,
    MlKem1024,
}

#[repr(C)]
pub struct CryptoKeyFacts {
    /// `WebCore::CryptoKeyUsageBitmap`.
    pub usages: i32,
    pub class: KeyClass,
    pub algorithm: Algorithm,
    /// `None` unless the class is HMAC or RSA.
    pub hash: Algorithm,
    pub is_private: bool,
    pub is_extractable: bool,
}

#[expect(improper_ctypes, reason = "C++ only hands `Parts` back")]
unsafe extern "C" {
    safe fn Bun__Clone__exportCertificate(
        certificate: JsLocal<'_, Certificate>,
        parts: &mut Parts,
    ) -> bool;
    safe fn Bun__Clone__tryImportCertificate<'a>(heap: &JsHeap<'a>, der: &Input<'_>) -> Maybe<'a>;
    safe fn Bun__Clone__exportKeyObject(
        key: JsLocal<'_, KeyObject>,
        kind: &mut KeyType,
        parts: &mut Parts,
    ) -> bool;
    safe fn Bun__Clone__tryImportKeyObject<'a>(
        heap: &JsHeap<'a>,
        kind: KeyType,
        key: &Input<'_>,
    ) -> Maybe<'a>;
    #[link_name = "Bun__Clone__isExtractable"]
    pub safe fn is_extractable(key: JsLocal<'_, CryptoKey>) -> bool;
    safe fn Bun__Clone__exportCryptoKey(
        key: JsLocal<'_, CryptoKey>,
        facts: &mut CryptoKeyFacts,
        parts: &mut Parts,
    ) -> bool;
    safe fn Bun__Clone__tryImportCryptoKey<'a>(
        heap: &JsHeap<'a>,
        facts: &CryptoKeyFacts,
        curve: Option<&TextInput<'_>>,
        parts: &FfiSlice<'_, Input<'_>>,
    ) -> Maybe<'a>;
}

/// One part: DER.
pub fn export_certificate(certificate: JsLocal<'_, Certificate>) -> Option<Parts> {
    Parts::from(|parts| Bun__Clone__exportCertificate(certificate, parts))
}

pub fn try_import_certificate<'a>(
    heap: &JsHeap<'a>,
    der: Input<'_>,
) -> JsResult<Option<JsLocal<'a>>> {
    or_absent(heap.global_object(), || {
        Bun__Clone__tryImportCertificate(heap, &der)
    })
}

/// One part: the secret, or PEM.
pub fn export_key_object(key: JsLocal<'_, KeyObject>) -> Option<(KeyType, Parts)> {
    let mut kind = KeyType::Secret;
    let parts = Parts::from(|parts| Bun__Clone__exportKeyObject(key, &mut kind, parts))?;
    Some((kind, parts))
}

pub fn try_import_key_object<'a>(
    heap: &JsHeap<'a>,
    kind: KeyType,
    key: Input<'_>,
) -> JsResult<Option<JsLocal<'a>>> {
    or_absent(heap.global_object(), || {
        Bun__Clone__tryImportKeyObject(heap, kind, &key)
    })
}

/// An EC key has two parts, the name of its curve first. An RSA key has its numbers. Any other has one.
pub fn export_crypto_key(key: JsLocal<'_, CryptoKey>) -> Option<(CryptoKeyFacts, Parts)> {
    let mut facts = CryptoKeyFacts {
        usages: 0,
        class: KeyClass::Raw,
        algorithm: Algorithm::None,
        hash: Algorithm::None,
        is_private: false,
        is_extractable: false,
    };
    let parts = Parts::from(|parts| Bun__Clone__exportCryptoKey(key, &mut facts, parts))?;
    Some((facts, parts))
}

/// `None` unless all of it makes a key.
pub fn try_import_crypto_key<'a>(
    heap: &JsHeap<'a>,
    facts: &CryptoKeyFacts,
    curve: Option<TextInput<'_>>,
    parts: &[Input<'_>],
) -> JsResult<Option<JsLocal<'a>>> {
    or_absent(heap.global_object(), || {
        Bun__Clone__tryImportCryptoKey(heap, facts, curve.as_ref(), &parts.into())
    })
}
