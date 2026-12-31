use core::ops::Range;
use std::sync::{Arc, Weak};

use bun_alloc::{AllocError, WTFStringImplStruct};
use bun_collections::smallvec::SmallVec;
use bun_core::ffi::FfiSlice;
use bun_core::{EncodedSlice, SharedString};

use crate::bindgen::{DirectValue, Fresh, JsHeap, JsHidden, JsLocal, Maybe, OrEmpty};
use crate::js_object::Identifier;
use crate::marked_list::RawMarkedList;
use crate::{JSObject, JSString, JSValue, JsResult, MarkedList, MarkedValues};

bun_opaque::opaque_handle! {
    /// `JSC::JSFinalObject`: what `{}` and `new` on a class make.
    pub struct JSFinalObject;
    /// What code that is compiled ahead of time makes in its place.
    pub struct JSCompiledObject;
    pub struct Structure;
    /// The `JSC::Structure` of plain objects with a writable data property in each slot, or a dictionary to copy for one.
    pub struct PlainObjectStructure;
}

pub type Shape<'a> = JsHidden<'a, PlainObjectStructure>;

type New<'h, 'a> = JsLocal<'a, Fresh<'h, JSFinalObject>>;

// ───────────────────────────── reading ─────────────────────────────

#[repr(C)]
#[derive(Clone, Copy)]
pub struct OwnProperty<'p> {
    pub name: &'p WTFStringImplStruct,
    /// Where the function that listed it says that the value is.
    pub slot: i32,
}

impl OwnProperty<'_> {
    #[inline]
    pub fn to_identifier(self) -> Identifier {
        Identifier::from_atom(self.name).expect("the name of a property")
    }
}

#[repr(C)]
pub struct StringField<'a> {
    name: &'a WTFStringImplStruct,
    pub value: JsLocal<'a, JSString>,
}

impl StringField<'_> {
    #[inline]
    pub fn to_identifier(&self) -> Identifier {
        Identifier::from_atom(self.name).expect("the name of a property")
    }
}

/// What becomes of an object that has a symbol for a key, or a property that is not enumerable.
#[repr(u8)]
#[derive(Clone, Copy)]
pub enum OtherProperties {
    Skip,
    Refuse,
}

/// What [`with_enumerable_slots`](JsLocal::with_enumerable_slots) is good for.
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

unsafe extern "C" {
    safe fn JSC__JSFinalObject__structureID(object: JsLocal<'_, JSFinalObject>) -> u32;
    safe fn JSC__JSFinalObject__structure<'a>(
        object: JsLocal<'a, JSFinalObject>,
    ) -> JsHidden<'a, Structure>;
    safe fn JSC__JSFinalObject__listing(object: JsLocal<'_, JSFinalObject>) -> Listing;
    safe fn JSC__JSFinalObject__hasOnlyEnumerableSlots(object: JsLocal<'_, JSFinalObject>) -> bool;
    safe fn JSC__JSFinalObject__createWithoutPrototype<'h, 'a>(heap: &'h JsHeap<'a>)
    -> New<'h, 'a>;
    safe fn JSC__JSFinalObject__createWithPrototype<'h, 'a>(
        heap: &'h JsHeap<'a>,
        prototype: JsLocal<'a, JSObject>,
    ) -> New<'h, 'a>;
    safe fn JSC__JSFinalObject__slotCount(object: JsLocal<'_, JSFinalObject>) -> usize;
    fn JSC__JSFinalObject__copyEnumerableSlots(
        object: JsLocal<'_, JSFinalObject>,
        heap: &JsHeap<'_>,
        properties: *mut OwnProperty<'_>,
    ) -> usize;
    fn JSC__CompiledObject__copyEnumerableFields(
        object: JsLocal<'_, JSCompiledObject>,
        heap: &JsHeap<'_>,
        properties: *mut OwnProperty<'_>,
        capacity: usize,
        values: &RawMarkedList,
        others: OtherProperties,
    ) -> isize;
    fn JSC__CompiledObject__stringFields<'a>(
        object: JsLocal<'a, JSCompiledObject>,
        fields: *mut StringField<'a>,
        capacity: usize,
    ) -> isize;
    safe fn JSC__JSFinalObject__slot<'a>(
        object: JsLocal<'a, JSFinalObject>,
        slot: i32,
    ) -> DirectValue<'a>;
    safe fn JSC__JSFinalObject__inlineSize(object: JsLocal<'_, JSFinalObject>) -> u32;
    safe fn JSC__JSFinalObject__outOfLineSize(object: JsLocal<'_, JSFinalObject>) -> u32;
    fn JSC__JSFinalObject__inlineSlot<'a>(
        object: JsLocal<'a, JSFinalObject>,
        index: u32,
    ) -> DirectValue<'a>;
    fn JSC__JSFinalObject__setInlineSlot(
        object: New<'_, '_>,
        heap: &JsHeap<'_>,
        index: u32,
        value: JsLocal<'_>,
    );
    safe fn JSC__JSFinalObject__setSlot(
        object: New<'_, '_>,
        heap: &JsHeap<'_>,
        slot: i32,
        value: JsLocal<'_>,
    );
}

pub type StringFields<'a> = SmallVec<[StringField<'a>; 16]>;
type OwnProperties<'p> = SmallVec<[OwnProperty<'p>; 32]>;

impl<'a> JsLocal<'a, JSFinalObject> {
    /// No other structure has it while this one is alive.
    #[inline]
    pub fn structure_id(self) -> u32 {
        JSC__JSFinalObject__structureID(self)
    }

    pub fn structure(self) -> JsHidden<'a, Structure> {
        JSC__JSFinalObject__structure(self)
    }

    #[inline]
    pub fn listing(self) -> Listing {
        JSC__JSFinalObject__listing(self)
    }

    /// It has no elements, accessors, symbols for keys or hidden properties. To change a property gives it another structure.
    #[inline]
    pub fn has_only_enumerable_slots(self) -> bool {
        JSC__JSFinalObject__hasOnlyEnumerableSlots(self)
    }

    /// The enumerable properties that are no elements, for [`slot`](Self::slot). `f` is `Send` so that it has nothing to delete one with.
    pub fn with_enumerable_slots<R>(
        self,
        heap: &JsHeap<'a>,
        f: impl FnOnce(&[OwnProperty<'_>]) -> R + Send,
    ) -> Result<R, AllocError> {
        let mut properties = OwnProperties::new();
        self.copy_enumerable_slots(heap, &mut properties)?;
        let result = f(&properties);
        self.keep_alive();
        Ok(result)
    }

    /// `properties` is empty.
    fn copy_enumerable_slots(
        self,
        heap: &JsHeap<'a>,
        properties: &mut OwnProperties<'_>,
    ) -> Result<(), AllocError> {
        let count = JSC__JSFinalObject__slotCount(self);
        properties.try_reserve(count).map_err(|_| AllocError)?;
        // SAFETY: each property has a slot, and C++ returns how many it wrote.
        unsafe {
            let room = properties.as_mut_ptr();
            properties.set_len(JSC__JSFinalObject__copyEnumerableSlots(self, heap, room));
        }
        Ok(())
    }

    #[inline]
    pub fn slot(self, slot: i32) -> DirectValue<'a> {
        JSC__JSFinalObject__slot(self, slot)
    }

    /// Those that are no [`InlineSlots`].
    #[inline]
    pub fn out_of_line_slots(self) -> Range<i32> {
        FIRST_OUT_OF_LINE_SLOT
            ..FIRST_OUT_OF_LINE_SLOT + JSC__JSFinalObject__outOfLineSize(self) as i32
    }
}

impl<'a> JsLocal<'a, JSCompiledObject> {
    /// Adds all of its properties to `fields`, which is empty, if they are few and strings.
    pub fn list_string_fields(self, fields: &mut StringFields<'a>) -> bool {
        let (room, capacity) = (fields.as_mut_ptr(), fields.capacity());
        // SAFETY: C++ writes `capacity` at most, and returns how many it wrote.
        unsafe {
            let count = usize::try_from(JSC__CompiledObject__stringFields(self, room, capacity));
            fields.set_len(count.unwrap_or(0));
            count.is_ok()
        }
    }

    /// As for a final object, but a slot is an index in `values`. `None` if it takes [`own_enumerable_names`](JsLocal::own_enumerable_names).
    pub fn with_enumerable_fields<R>(
        self,
        heap: &JsHeap<'a>,
        values: MarkedList<'_, DirectValue<'a>>,
        others: OtherProperties,
        f: impl FnOnce(&[OwnProperty<'_>]) -> R + Send,
    ) -> Result<Option<R>, AllocError> {
        let result = (self.enumerable_fields(heap, values, others)?).map(|it| f(&it));
        self.keep_alive();
        Ok(result)
    }

    fn enumerable_fields<'p>(
        self,
        heap: &JsHeap<'a>,
        values: MarkedList<'_, DirectValue<'a>>,
        others: OtherProperties,
    ) -> Result<Option<OwnProperties<'p>>, AllocError> {
        let (mut properties, length) = (OwnProperties::new(), values.len());
        loop {
            let (room, capacity) = (properties.as_mut_ptr(), properties.capacity());
            // SAFETY: C++ writes `capacity` at most, appends their values, and returns how many there are.
            let count = unsafe {
                let values = values.raw();
                JSC__CompiledObject__copyEnumerableFields(
                    self, heap, room, capacity, values, others,
                )
            };
            match usize::try_from(count) {
                Ok(count) if count <= capacity => {
                    // SAFETY: as above.
                    unsafe { properties.set_len(count) };
                    return Ok(Some(properties));
                }
                Ok(count) => {
                    values.truncate(length);
                    properties.try_reserve(count).map_err(|_| AllocError)?;
                }
                Err(_) => {
                    values.truncate(length);
                    return Ok(None);
                }
            }
        }
    }
}

const FIRST_OUT_OF_LINE_SLOT: i32 = 64;

/// The first slots of an object, which are in its cell. A cell keeps its size.
pub struct InlineSlots<'a, T> {
    object: JsLocal<'a, T>,
    count: u32,
}

impl<'a> InlineSlots<'a, JSFinalObject> {
    /// Those that are in use.
    #[inline]
    pub fn of(object: JsLocal<'a, JSFinalObject>) -> Self {
        let count = JSC__JSFinalObject__inlineSize(object);
        Self { object, count }
    }

    /// As [`slot`](JsLocal::slot), unless JavaScript has changed the object since.
    #[inline]
    pub fn get(&self, slot: i32) -> DirectValue<'a> {
        if (slot as u32) < self.count {
            // SAFETY: it has been initialized, and the engine leaves nothing stale in a slot that it gives up.
            return unsafe { JSC__JSFinalObject__inlineSlot(self.object, slot as u32) };
        }
        self.object.slot(slot)
    }

    #[inline]
    pub fn range(&self) -> Range<i32> {
        0..self.count as i32
    }

    /// Whether the object has no others.
    #[inline]
    pub fn are_all(&self) -> bool {
        self.object.out_of_line_slots().is_empty()
    }
}

impl<'a, 'h> InlineSlots<'a, Fresh<'h, JSFinalObject>> {
    /// Those that are in use.
    #[inline]
    pub fn of_fresh(object: New<'h, 'a>) -> Self {
        let count = JSC__JSFinalObject__inlineSize(object.as_seen());
        Self { object, count }
    }

    /// Those outside of the cell are numbered as if they followed. Aborts if there is no such slot.
    #[inline]
    pub fn set(&self, heap: &JsHeap<'a>, number: u32, value: JsLocal<'a>) {
        if number < self.count {
            // SAFETY: it is in the part of the cell that the collector visits, and what is fresh has no accessors.
            return unsafe { JSC__JSFinalObject__setInlineSlot(self.object, heap, number, value) };
        }
        let slot = FIRST_OUT_OF_LINE_SLOT + (number - self.count) as i32;
        self.object.set_slot(heap, slot, value);
    }
}

// ───────────────────────────── creating ─────────────────────────────

/// The names for an object with too many properties to share its structure.
pub struct DictionaryNames {
    /// Atoms that differ, none of which names an element.
    names: Vec<SharedString>,
    /// Their addresses. The length is a power of two, and half of them at least are 0.
    seen: Vec<usize>,
}

/// Atoms that differ, none of which names an element. Any VM can make a dictionary with them.
pub struct SharedNames(Vec<SharedString>);

unsafe extern "C" {
    safe fn JSC__JSFinalObject__createWithRoomFor<'h, 'a>(
        heap: &'h JsHeap<'a>,
        property_count: usize,
    ) -> New<'h, 'a>;
    safe fn JSC__JSFinalObject__createBlank<'h, 'a>(
        heap: &'h JsHeap<'a>,
        shape: Shape<'a>,
    ) -> New<'h, 'a>;
    fn JSC__JSFinalObject__createWithValues<'h, 'a>(
        heap: &'h JsHeap<'a>,
        shape: Shape<'a>,
        values: &FfiSlice<'_, JSValue>,
        count: usize,
    ) -> New<'h, 'a>;
    safe fn JSC__JSFinalObject__deleteProperty(
        object: New<'_, '_>,
        heap: &JsHeap<'_>,
        name: &EncodedSlice<'_>,
    ) -> bool;
    safe fn JSC__JSFinalObject__shape<'a>(object: New<'_, 'a>) -> OrEmpty<Shape<'a>>;
    safe fn JSC__Structure__emptyWithRoomFor<'a>(
        heap: &JsHeap<'a>,
        property_count: usize,
    ) -> OrEmpty<Shape<'a>>;
    safe fn JSC__Structure__forRequestHeaders<'a>(
        heap: &JsHeap<'a>,
        names: &FfiSlice<'_>,
    ) -> OrEmpty<Shape<'a>>;
    safe fn JSC__Structure__rememberForRequestHeaders(
        heap: &JsHeap<'_>,
        names: &FfiSlice<'_>,
        object: New<'_, '_>,
    );
    safe fn JSC__Structure__createWithPermanentProperties<'a>(
        heap: &JsHeap<'a>,
        prototype: JsLocal<'a, JSObject>,
        names: &FfiSlice<'_, Identifier>,
    ) -> Shape<'a>;
    safe fn JSC__Structure__existingTransitionLatin1<'a>(
        shape: Shape<'a>,
        heap: &JsHeap<'a>,
        name: &FfiSlice<'_>,
    ) -> OrEmpty<Shape<'a>>;
    safe fn JSC__Structure__existingTransitionUTF16<'a>(
        shape: Shape<'a>,
        heap: &JsHeap<'a>,
        name: &FfiSlice<'_, u16>,
    ) -> OrEmpty<Shape<'a>>;
    safe fn JSC__Structure__slotCount(shape: Shape<'_>) -> usize;
    safe fn JSC__Structure__inlineCapacity(shape: Shape<'_>) -> usize;
    safe fn JSC__Structure__makesDictionary(property_count: usize) -> bool;
    fn JSC__Structure__createDictionary<'a>(
        heap: &JsHeap<'a>,
        names: &FfiSlice<'_, SharedString>,
    ) -> Shape<'a>;
    fn JSC__JSFinalObject__createDictionary<'h, 'a>(
        heap: &'h JsHeap<'a>,
        names: &FfiSlice<'_, SharedString>,
        values: &FfiSlice<'_, JSValue>,
    ) -> New<'h, 'a>;
    fn JSC__JSFinalObject__createBlankDictionary<'h, 'a>(
        heap: &'h JsHeap<'a>,
        names: &FfiSlice<'_, SharedString>,
    ) -> New<'h, 'a>;
    safe fn JSC__Identifier__createUnlessIndex(
        heap: &JsHeap<'_>,
        name: &EncodedSlice<'_>,
    ) -> Option<SharedString>;
}

impl<'a> JsHeap<'a> {
    /// `Object.create(null)`
    #[inline]
    pub fn create_object_without_prototype(&self) -> New<'_, 'a> {
        JSC__JSFinalObject__createWithoutPrototype(self)
    }

    /// `Object.create(prototype)`
    pub fn create_object_with_prototype(&self, prototype: JsLocal<'a, JSObject>) -> New<'_, 'a> {
        JSC__JSFinalObject__createWithPrototype(self, prototype)
    }

    #[inline]
    pub fn create_object_with_room_for(&self, property_count: usize) -> New<'_, 'a> {
        JSC__JSFinalObject__createWithRoomFor(self, property_count)
    }

    /// What [`create_object_with_room_for`](Self::create_object_with_room_for) starts from, unless that many properties make a dictionary.
    pub fn empty_shape(&self, property_count: usize) -> Option<Shape<'a>> {
        JSC__Structure__emptyWithRoomFor(self, property_count).get()
    }

    /// What [`remember_shape_for_request_headers`](Self::remember_shape_for_request_headers) was told, unless `Object.prototype` has changed since.
    pub fn shape_for_request_headers(&self, names: &[u8]) -> Option<Shape<'a>> {
        JSC__Structure__forRequestHeaders(self, &names.into()).get()
    }

    /// `object` is what `req.headers` is for these names.
    pub fn remember_shape_for_request_headers(&self, names: &[u8], object: New<'_, 'a>) {
        JSC__Structure__rememberForRequestHeaders(self, &names.into(), object);
    }

    /// The properties cannot be deleted. Aborts unless the names differ, name no element and fit in a cell.
    pub fn create_permanent_shape(
        &self,
        prototype: JsLocal<'a, JSObject>,
        names: &[Identifier],
    ) -> Shape<'a> {
        JSC__Structure__createWithPermanentProperties(self, prototype, &FfiSlice::new(names))
    }
}

impl<'a> Shape<'a> {
    #[inline]
    pub fn slot_count(self) -> usize {
        JSC__Structure__slotCount(self)
    }

    /// `self` and one more property, if an object has had that shape.
    #[inline]
    pub fn existing_with_latin1(self, heap: &JsHeap<'a>, name: &[u8]) -> Option<Self> {
        JSC__Structure__existingTransitionLatin1(self, heap, &name.into()).get()
    }

    pub fn existing_with_utf16(self, heap: &JsHeap<'a>, name: &[u16]) -> Option<Self> {
        JSC__Structure__existingTransitionUTF16(self, heap, &FfiSlice::new(name)).get()
    }

    /// All properties are `undefined`.
    #[inline]
    pub fn create_blank_object<'h>(self, heap: &'h JsHeap<'a>) -> New<'h, 'a> {
        JSC__JSFinalObject__createBlank(heap, self)
    }

    /// Takes the values from `start` on. Aborts unless there is one for each slot.
    #[inline]
    pub fn create_object<'h>(
        self,
        heap: &'h JsHeap<'a>,
        values: MarkedValues<'_, 'a>,
        start: usize,
    ) -> New<'h, 'a> {
        let count = values.len() - start;
        let padding = JSC__Structure__inlineCapacity(self).saturating_sub(count);
        // SAFETY: C++ adds nothing to `values`, and is told how many are no padding.
        unsafe {
            values.take(start, padding, |values| {
                JSC__JSFinalObject__createWithValues(heap, self, values, count)
            })
        }
    }
}

impl<'a> New<'_, 'a> {
    /// For more objects with the same properties.
    pub fn shape(self) -> Option<Shape<'a>> {
        JSC__JSFinalObject__shape(self).get()
    }

    /// Aborts if there is no such slot.
    #[inline]
    pub fn set_slot(self, heap: &JsHeap<'a>, slot: i32, value: JsLocal<'a>) {
        JSC__JSFinalObject__setSlot(self, heap, slot, value);
    }

    pub fn delete(self, heap: &JsHeap<'a>, name: EncodedSlice<'_>) -> JsResult<()> {
        heap.false_is_throw(|| JSC__JSFinalObject__deleteProperty(self, heap, &name))
    }
}

impl DictionaryNames {
    /// `None` unless that many properties make a dictionary, or if there is no memory.
    pub fn try_new(property_count: usize) -> Option<Self> {
        if !JSC__Structure__makesDictionary(property_count) {
            return None;
        }
        let (mut names, mut seen) = (Vec::new(), Vec::new());
        let size = property_count.checked_next_power_of_two()?.checked_mul(2)?;
        names.try_reserve_exact(size / 2).ok()?;
        seen.try_reserve_exact(size).ok()?;
        seen.resize(size, 0);
        Some(Self { names, seen })
    }

    /// False if `name` is that of an element, comes twice or has no room.
    #[inline]
    pub fn try_add(&mut self, heap: &JsHeap<'_>, name: EncodedSlice<'_>) -> bool {
        if self.names.len() * 2 == self.seen.len() {
            return false;
        }
        let Some(name) = JSC__Identifier__createUnlessIndex(heap, &name) else {
            return false;
        };
        let (address, mask) = (core::ptr::from_ref(&*name).addr(), self.seen.len() - 1);
        let mut index = (address.wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 24) & mask;
        while self.seen[index] != 0 {
            if self.seen[index] == address {
                return false;
            }
            index = (index + 1) & mask;
        }
        self.seen[index] = address;
        self.names.push(name);
        true
    }

    /// As [`Shape::create_object`]. Aborts unless there is a name for each value.
    pub fn create_object<'h, 'a>(
        self,
        heap: &'h JsHeap<'a>,
        values: MarkedValues<'_, 'a>,
        start: usize,
    ) -> New<'h, 'a> {
        let names = FfiSlice::new(&self.names);
        // SAFETY: `try_add` has made `names` what the field says. C++ adds nothing to `values`.
        unsafe {
            values.take(start, 0, |values| {
                JSC__JSFinalObject__createDictionary(heap, &names, values)
            })
        }
    }

    /// For many objects. Aborts if there are too few names for a dictionary.
    pub fn into_shape<'a>(self, heap: &JsHeap<'a>) -> Shape<'a> {
        // SAFETY: `try_add` has made `names` what the field says.
        unsafe { JSC__Structure__createDictionary(heap, &FfiSlice::new(&self.names)) }
    }
}

impl SharedNames {
    /// Those of [`with_enumerable_slots`](JsLocal::with_enumerable_slots), from `recent` if they are there.
    pub fn of<'a>(
        heap: &JsHeap<'a>,
        object: JsLocal<'a, JSFinalObject>,
        recent: &[Weak<Self>],
    ) -> Result<Arc<Self>, AllocError> {
        object.with_enumerable_slots(heap, |all| {
            let mut recent = recent.iter().filter_map(Weak::upgrade);
            if let Some(same) = recent.find(|it| it.are_those_of(all)) {
                return Ok(same);
            }
            let mut names = Vec::new();
            names.try_reserve_exact(all.len()).map_err(|_| AllocError)?;
            let atoms = all.iter().map(|it| SharedString::from_atom(it.name));
            names.extend(atoms.map(|it| it.expect("the name of a property")));
            Ok(Arc::new(Self(names)))
        })?
    }

    fn are_those_of(&self, all: &[OwnProperty<'_>]) -> bool {
        self.0.len() == all.len()
            && (self.0.iter().zip(all))
                .all(|(name, it)| core::ptr::eq(core::ptr::from_ref(&**name), it.name))
    }

    #[inline]
    pub fn as_slice(&self) -> &[SharedString] {
        &self.0
    }

    pub fn memory_cost(&self) -> usize {
        let overhead = size_of::<SharedString>() + size_of::<WTFStringImplStruct>();
        self.0.iter().map(|it| overhead + it.byte_length()).sum()
    }

    /// As [`Shape::create_blank_object`]. Aborts if there are too few names for a dictionary.
    pub fn create_blank_object<'h, 'a>(&self, heap: &'h JsHeap<'a>) -> New<'h, 'a> {
        // SAFETY: the names of the slots of one object are what the type says.
        unsafe { JSC__JSFinalObject__createBlankDictionary(heap, &FfiSlice::new(&self.0)) }
    }

    /// As [`DictionaryNames::into_shape`].
    pub fn to_shape<'a>(&self, heap: &JsHeap<'a>) -> Shape<'a> {
        // SAFETY: as above.
        unsafe { JSC__Structure__createDictionary(heap, &FfiSlice::new(&self.0)) }
    }
}

// ───────────────────────────── copying ─────────────────────────────

unsafe extern "C" {
    safe fn JSC__JSFinalObject__shapeForCopy<'a>(
        source: JsLocal<'a, JSFinalObject>,
        heap: &JsHeap<'a>,
    ) -> OrEmpty<Shape<'a>>;
    safe fn JSC__JSFinalObject__tryCopy<'h, 'a>(
        source: JsLocal<'a, JSFinalObject>,
        heap: &'h JsHeap<'a>,
        shape: Shape<'a>,
    ) -> Maybe<'a, Fresh<'h, JSFinalObject>>;
    safe fn JSC__JSFinalObject__tryCopySlots<'h, 'a>(
        source: JsLocal<'a, JSFinalObject>,
        heap: &'h JsHeap<'a>,
        shape: Shape<'a>,
    ) -> Maybe<'a, Fresh<'h, JSFinalObject>>;
    safe fn JSC__JSObject__tryCopyEnumerableProperties<'h, 'a>(
        source: JsLocal<'a, JSObject>,
        heap: &'h JsHeap<'a>,
    ) -> Maybe<'a, Fresh<'h, JSFinalObject>>;
    safe fn JSC__CompiledObject__tryCopy<'h, 'a>(
        source: JsLocal<'a, JSCompiledObject>,
        heap: &'h JsHeap<'a>,
        only_if_flat: bool,
    ) -> Maybe<'a, Fresh<'h, JSFinalObject>>;
    safe fn JSC__CompiledObject__rememberStructureOfCopy(
        source: JsLocal<'_, JSCompiledObject>,
        heap: &JsHeap<'_>,
        copy: New<'_, '_>,
    );
}

/// A copy has the values of its source. None is made of an object with accessors.
impl<'a> JsLocal<'a, JSFinalObject> {
    /// Its structure, if a plain object of this realm can have it.
    #[inline]
    pub fn shape_for_copy(self, heap: &JsHeap<'a>) -> Option<Shape<'a>> {
        JSC__JSFinalObject__shapeForCopy(self, heap).get()
    }

    /// If `shape` is its structure.
    #[inline]
    pub fn try_copy<'h>(self, heap: &'h JsHeap<'a>, shape: Shape<'a>) -> Option<New<'h, 'a>> {
        JSC__JSFinalObject__tryCopy(self, heap, shape).get()
    }

    /// Slot by slot, if every slot has an enumerable property, in order, and `shape` has as many.
    #[inline]
    pub fn try_copy_slots<'h>(self, heap: &'h JsHeap<'a>, shape: Shape<'a>) -> Option<New<'h, 'a>> {
        JSC__JSFinalObject__tryCopySlots(self, heap, shape).get()
    }
}

impl<'a> JsLocal<'a, JSCompiledObject> {
    /// `None` if it takes [`try_copy_enumerable_properties`](JsLocal::try_copy_enumerable_properties).
    #[inline]
    pub fn try_copy<'h>(self, heap: &'h JsHeap<'a>) -> Option<New<'h, 'a>> {
        JSC__CompiledObject__tryCopy(self, heap, false).get()
    }

    /// As [`try_copy`](Self::try_copy). `None` as well if a value cannot stay in a clone.
    #[inline]
    pub fn try_copy_flat<'h>(self, heap: &'h JsHeap<'a>) -> Option<New<'h, 'a>> {
        JSC__CompiledObject__tryCopy(self, heap, true).get()
    }

    /// `copy` has its enumerable properties. The next object like it can be copied with [`try_copy`](Self::try_copy).
    pub fn remember_structure_of_copy(self, heap: &JsHeap<'a>, copy: New<'_, 'a>) {
        JSC__CompiledObject__rememberStructureOfCopy(self, heap, copy);
    }
}

impl<'a> JsLocal<'a, JSObject> {
    /// One by one, of a final or a compiled object.
    pub fn try_copy_enumerable_properties<'h>(self, heap: &'h JsHeap<'a>) -> Option<New<'h, 'a>> {
        JSC__JSObject__tryCopyEnumerableProperties(self, heap).get()
    }
}
