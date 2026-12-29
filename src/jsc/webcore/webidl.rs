//! What the classes that are lists of pairs share: <https://webidl.spec.whatwg.org>

use core::cell::Ref;

use bun_alloc::{AllocError, BabyVec};
use bun_collections::HashMap;
use bun_collections::smallvec::SmallVec;
use bun_core::strings::CodeUnits;
use bun_core::{EncodedSlice, WTFString};
use bun_sort::{SortByText as _, TextPart};

use crate::bindgen::{
    Callable, DirectValue, Error, JsHeap, JsLocal, JsScope, OrdinaryElements, Result,
};
use crate::js_final_object::{OtherProperties, OwnProperty, StringFields};
use crate::js_object::{Identifier, Writable};
use crate::{
    BuiltinName, ErrorCode, JSArray, JSCompiledObject, JSFinalObject, JSObject, JSString, JsResult,
    MarkedList,
};

pub type Pair = (WTFString, WTFString);

/// For one more. It grows as a `WTF::Vector<T>` does, which starts at 16.
#[inline]
pub fn try_make_room<T>(list: &mut BabyVec<T>) -> core::result::Result<(), AllocError> {
    let length = list.len();
    if length < list.capacity() {
        return Ok(());
    }
    let capacity = match length {
        ..16 => (length * 2).clamp(4, 16),
        _ => (length + length / 2).min(i32::MAX as usize / size_of::<T>()),
    };
    if capacity <= length {
        return Err(AllocError);
    }
    list.try_reserve_exact(capacity - length)
}

/// Fails where a `WTF::Vector<T>` would.
pub fn try_push<T>(list: &mut BabyVec<T>, element: T) -> core::result::Result<(), T> {
    if list.len() >= bun_core::String::max_length() / size_of::<T>() || try_make_room(list).is_err()
    {
        return Err(element);
    }
    list.push(element);
    Ok(())
}

/// The first element, and the others.
pub type Removed<T> = (Option<T>, Vec<T>);

#[inline]
pub fn size_of_text<'p>(pairs: impl Iterator<Item = &'p Pair>) -> usize {
    pairs
        .map(|it| it.0.byte_length() + it.1.byte_length())
        .sum()
}

/// Of what is at `start` or after it.
#[inline]
pub fn remove_all<T>(
    list: &mut BabyVec<T>,
    start: usize,
    is_removed: impl Fn(&T) -> bool,
) -> Removed<T> {
    let Some(first) = list[start..].iter().position(&is_removed) else {
        return (None, Vec::new());
    };
    let (first, mut others) = (start + first, Vec::new());
    let after_first = list.len() - first - 1;
    list.extract_if(first + 1, is_removed, |it| {
        if others.len() == others.capacity() {
            others.reserve_exact((3 * others.len() + 16).min(after_first - others.len()));
        }
        others.push(it);
    });
    (Some(list.remove(first)), others)
}

/// By code units. It is stable.
pub(super) fn sort_by_name<T>(list: &mut [T], name: impl Fn(&T) -> EncodedSlice<'_>) {
    let has_16_bit_name = list.iter().any(|it| name(it).is_16bit());
    let part = |it: &T, index| match name(it).code_units() {
        CodeUnits::U8(latin1) if !has_16_bit_name => TextPart::of_bytes(latin1, index),
        CodeUnits::U8(latin1) => TextPart::of_16_bit_units(latin1, index),
        CodeUnits::U16(utf16) => TextPart::of_16_bit_units(utf16, index),
    };
    list.sort_by_text(part, |a, b| name(a).cmp_code_units(name(b)));
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum StringType {
    Dom,
    Usv,
    Byte,
}

impl StringType {
    #[inline]
    pub fn convert<'a>(self, cx: &mut JsScope<'a>, value: JsLocal<'a>) -> JsResult<WTFString> {
        if self == Self::Usv && value.to_js().is_symbol() {
            let message = format_args!("Cannot convert a Symbol value to a string");
            return Err(cx.global().throw_type_error(message));
        }
        let string = value.to_wtf_string(cx)?;
        self.narrow(string).ok_or_else(|| throw_type_error(cx))
    }

    /// `None` if `string` is not of this type.
    #[inline]
    fn narrow(self, string: WTFString) -> Option<WTFString> {
        use bun_core::WTFStringImplExt as _;
        match self {
            Self::Dom => Some(string),
            Self::Usv => Some(string.into_well_formed()),
            Self::Byte => string.to_encoded_slice().is_latin1().then_some(string),
        }
    }
}

#[cold]
fn throw_type_error(cx: &mut JsScope<'_>) -> crate::JsError {
    cx.global().throw_type_error(format_args!("Type error"))
}

/// `sequence<sequence<T>>`. `each` gets `None` for a sequence that is no pair. Of `USVString`s it is a query, for which that throws as in Node.
pub fn convert_sequence_of_pairs<'a>(
    cx: &mut JsScope<'a>,
    sequence: JsLocal<'a, JSObject>,
    iterator_method: JsLocal<'a, Callable>,
    string_type: StringType,
    mut each: impl FnMut(Option<Pair>) -> core::result::Result<(), AllocError>,
) -> JsResult<()> {
    let mut room = Room::for_elements_of(size_of::<Pair>());
    sequence.try_for_each_with(cx, iterator_method, |cx, item| {
        each(convert_pair(cx, item, string_type)?).map_err(|AllocError| throw_type_error(cx))?;
        room.take(cx)
    })
}

/// Ends a sequence that has no end.
struct Room(usize);

impl Room {
    fn for_elements_of(size: usize) -> Self {
        Self(i32::MAX as usize / size)
    }

    #[inline]
    fn take(&mut self, cx: &mut JsScope<'_>) -> JsResult<()> {
        self.0 = (self.0.checked_sub(1)).ok_or_else(|| throw_type_error(cx))?;
        Ok(())
    }
}

pub(super) fn not_a_sequence<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    let message = format_args!("Value is not a sequence");
    heap.error_with_code(ErrorCode::ERR_INVALID_ARG_TYPE, message)
}

/// `sequence<T>`, which fails where a `WTF::Vector` of elements of that size would.
pub(super) fn for_each_in_sequence<'a>(
    cx: &mut JsScope<'a>,
    sequence: JsLocal<'a>,
    element_size: usize,
    mut each: impl FnMut(&mut JsScope<'a>, JsLocal<'a>) -> Result<'a, ()>,
) -> JsResult<()> {
    if sequence.downcast::<JSObject>().is_none() {
        return Err(not_a_sequence(&cx.heap).into_js_error(cx.global()));
    }
    let mut room = Room::for_elements_of(element_size);
    sequence.try_for_each(cx, |cx, element| {
        each(cx, element).map_err(|error| error.into_js_error(cx.global()))?;
        room.take(cx)
    })
}

/// `createSequenceConverter` of Node's lib/internal/webidl.js, which does not close the iterator.
pub(super) fn for_each_in_sequence_or<'a>(
    cx: &mut JsScope<'a>,
    sequence: JsLocal<'a>,
    element_size: usize,
    error: &dyn Fn(&JsHeap<'a>) -> Error<'a>,
    each: &mut dyn FnMut(&mut JsScope<'a>, JsLocal<'a>) -> Result<'a, ()>,
) -> Result<'a, ()> {
    let mut room = Room::for_elements_of(element_size);
    let array = sequence.downcast::<JSArray>();
    if let Some(array) = array.filter(|it| it.is_iterated_unobservably()) {
        let mut index = 0;
        while index < array.length() {
            let element = sequence.to_js().get_index(cx.global(), index)?;
            let element = JsLocal::new(&cx.heap, element);
            each(cx, element)?;
            room.take(cx)?;
            index += 1;
        }
        return Ok(());
    }
    let missing = |cx: &JsScope<'a>| error(&cx.heap);
    let iterable = sequence.downcast::<JSObject>().ok_or_else(|| missing(cx))?;
    let method = iterable.get(cx, BuiltinName::iterator)?.as_callable();
    let method = method.ok_or_else(|| missing(cx))?;
    let iterator = method.call_in_loop(cx, iterable, [])?;
    let iterator = iterator.downcast::<JSObject>().ok_or_else(|| missing(cx))?;
    let next = iterator.get(cx, BuiltinName::next)?.as_callable();
    let next = next.ok_or_else(|| missing(cx))?;
    loop {
        let result = next.call_in_loop(cx, iterator, [])?.downcast::<JSObject>();
        let result = result.ok_or_else(|| missing(cx))?;
        let Some(element) = result.value_of_iterator_result(cx)? else {
            return Ok(());
        };
        each(cx, element)?;
        room.take(cx)?;
    }
}

fn convert_pair<'a>(
    cx: &mut JsScope<'a>,
    item: JsLocal<'a>,
    string_type: StringType,
) -> JsResult<Option<Pair>> {
    if let Some([name, value]) = item.downcast().and_then(two_strings) {
        let name = string_type.convert(cx, name.as_value())?;
        return Ok(Some((name, string_type.convert(cx, value.as_value())?)));
    }
    let (mut name, mut value, mut has_more) = (None, None, false);
    let mut room = Room::for_elements_of(size_of::<WTFString>());
    let each = |cx: &mut JsScope<'a>, element| {
        let string = Some(string_type.convert(cx, element)?);
        match (&name, &value) {
            (None, _) => name = string,
            (_, None) => value = string,
            _ => has_more = true,
        }
        room.take(cx)
    };
    let (object, is_query) = (item.downcast::<JSObject>(), string_type == StringType::Usv);
    let is_plain_array =
        || (item.downcast::<JSArray>()).is_some_and(|it| it.is_iterated_unobservably());
    match object {
        Some(object) if is_query && !is_plain_array() => {
            if let Some(method) = object.iterator_property(cx)?.and_then(JsLocal::as_callable) {
                object.try_for_each_with(cx, method, each)?;
            }
        }
        Some(_) => item.try_for_each(cx, each)?,
        None if is_query => {}
        None => {
            let message = format_args!("Value is not a sequence");
            let error = (cx.heap).error_with_code(ErrorCode::ERR_INVALID_ARG_TYPE, message);
            return Err(error.into_js_error(cx.global()));
        }
    }
    let pair = name.zip(value).filter(|_| !has_more);
    if pair.is_none() && is_query {
        let message = format_args!("Each query pair must be an iterable [name, value] tuple");
        let error = (cx.heap).error_with_code(ErrorCode::ERR_INVALID_TUPLE, message);
        return Err(error.into_js_error(cx.global()));
    }
    Ok(pair)
}

fn two_strings(array: JsLocal<'_, JSArray>) -> Option<[JsLocal<'_, JSString>; 2]> {
    if array.length() != 2 || !array.is_iterated_unobservably() {
        return None;
    }
    let elements = array.upcast::<OrdinaryElements>();
    Some([
        elements.direct_element(0).downcast()?,
        elements.direct_element(1).downcast()?,
    ])
}

/// `record<T, T>`. Two names can convert to the same `USVString`.
pub fn convert_record<'a>(
    cx: &mut JsScope<'a>,
    record: JsLocal<'a, JSObject>,
    string_type: StringType,
    mut each: impl FnMut(Pair) -> core::result::Result<(), AllocError>,
) -> JsResult<()> {
    let mut entry = |cx: &mut JsScope<'a>, name: &Identifier, direct: Option<JsLocal<'a>>| {
        let Some(converted) = (name.as_string().cloned()).and_then(|it| string_type.narrow(it))
        else {
            return refuse_if_enumerable(cx, record, name);
        };
        let value = match direct {
            Some(value) => value,
            None => match record.get_if_own_enumerable(cx, name)? {
                Some(value) => value,
                None => return Ok(()),
            },
        };
        let value = string_type.convert(cx, value)?;
        each((converted, value)).map_err(|AllocError| throw_type_error(cx))
    };

    if let Some(object) = record.downcast::<JSFinalObject>()
        && object.has_only_enumerable_slots()
    {
        let (structure, id) = (object.structure(), object.structure_id());
        let slots = object.with_enumerable_slots(&cx.heap, hold_names);
        let mut slots = slots.map_err(|AllocError| throw_type_error(cx))?;
        for (name, slot) in &slots {
            let is_as_listed = object.structure_id() == id;
            entry(
                cx,
                name,
                is_as_listed.then(|| object.slot(*slot)).and_then(primitive),
            )?;
        }
        structure.keep_alive();
        return cx.heap.unless_thrown(|| slots.clear());
    }

    if let Some(object) = record.downcast::<JSCompiledObject>() {
        let mut fields = StringFields::new();
        if object.list_string_fields(&mut fields) {
            return (fields.iter())
                .try_for_each(|it| entry(cx, &it.to_identifier(), Some(it.value.as_value())));
        }
        let is_done = MarkedList::scope(|values| {
            let refuse = OtherProperties::Refuse;
            let fields = object.with_enumerable_fields(&cx.heap, values, refuse, hold_names);
            let Ok(Some(fields)) = fields else {
                return Ok(false);
            };
            let mut is_as_listed = true;
            for (name, index) in fields {
                let direct = values.get(index as usize).and_then(primitive);
                is_as_listed &= direct.is_some();
                entry(cx, &name, direct.filter(|_| is_as_listed))?;
            }
            JsResult::Ok(true)
        })?;
        if is_done {
            return Ok(());
        }
    }

    let names = record.own_keys(cx)?;
    (names.identifiers().iter()).try_for_each(|name| entry(cx, name, None))?;
    cx.heap.release(names)
}

fn hold_names(properties: &[OwnProperty<'_>]) -> SmallVec<[(Identifier, i32); 8]> {
    let hold = |it: &OwnProperty<'_>| (it.to_identifier(), it.slot);
    properties.iter().map(hold).collect()
}

/// What becomes a string without any code of the program.
#[inline]
fn primitive(value: DirectValue<'_>) -> Option<JsLocal<'_>> {
    (value.downcast::<JSString>().map(JsLocal::as_value)).or_else(|| value.immediate())
}

#[cold]
fn refuse_if_enumerable<'a>(
    cx: &mut JsScope<'a>,
    record: JsLocal<'a, JSObject>,
    name: &Identifier,
) -> JsResult<()> {
    if !record.is_own_enumerable(cx, name)? {
        return Ok(());
    }
    Err(match name.as_string() {
        Some(_) => throw_type_error(cx),
        None => (cx.global())
            .throw_type_error(format_args!("Cannot convert a Symbol value to a string")),
    })
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum IterationKind {
    Keys,
    Values,
    Entries,
}

/// `forEach`. `next` gives the name and the value.
#[inline]
pub fn for_each<'a>(
    cx: &mut JsScope<'a>,
    list: JsLocal<'a, JSObject>,
    callback: JsLocal<'a>,
    this_arg: JsLocal<'a>,
    mut next: impl FnMut(&JsHeap<'a>) -> Result<'a, Option<[JsLocal<'a>; 2]>>,
) -> Result<'a, ()> {
    let Some(callback) = callback.as_callable() else {
        let message = format_args!("Cannot call callback on a non-function");
        return Err((cx.heap).error_with_code(ErrorCode::ERR_INVALID_ARG_TYPE, message));
    };
    while let Some([name, value]) = cx.heap.unless_thrown(|| next(&cx.heap))?? {
        callback.call_in_loop(cx, this_arg, [value, name, list.as_value()])?;
    }
    Ok(())
}

/// One property for each name: the value, or an array if there are several.
pub fn group_by_name<'a, V: Clone>(
    heap: &JsHeap<'a>,
    to_string_tag: &'static str,
    entries: Ref<'_, [(WTFString, V)]>,
    value_to_js: impl Fn(V) -> JsLocal<'a>,
) -> Result<'a, JsLocal<'a, JSObject>> {
    struct Group {
        name: Identifier,
        first: usize,
        last: usize,
        count: usize,
    }
    let mut groups = SmallVec::<[Group; 8]>::new();
    // Each with where the next of its group is.
    let mut values = SmallVec::<[(Option<V>, usize); 8]>::new();
    values.try_reserve(entries.len()).map_err(|_| AllocError)?;
    let mut groups_by_name = HashMap::<usize, usize>::default();
    for (index, (name, value)) in entries.iter().enumerate() {
        values.push((Some(value.clone()), 0));
        let name = Identifier::from_wtf(heap, name);
        let group = if values.spilled() {
            *groups_by_name
                .entry(name.address())
                .or_insert_with(|| groups.len())
        } else {
            (groups
                .iter()
                .position(|it| it.name.address() == name.address()))
            .unwrap_or(groups.len())
        };
        match groups.get_mut(group) {
            Some(group) => {
                values[group.last].1 = index;
                (group.last, group.count) = (index, group.count + 1);
            }
            None => groups.push(Group {
                name,
                first: index,
                last: index,
                count: 1,
            }),
        }
    }
    drop(entries);

    let object = heap.create_object_with_room_for(groups.len() + 1);
    (object.upcast()).put_to_string_tag(heap, to_string_tag, Writable::No);
    for group in &groups {
        let mut index = group.first;
        let mut next = || {
            let value = values[index].0.take().expect("it is in one group");
            index = values[index].1;
            value_to_js(value)
        };
        let value = match group.count {
            1 => next(),
            count => heap.create_array(0..count, |_, _| Ok(next()))?.as_value(),
        };
        object
            .upcast()
            .put_by_identifier(heap, &group.name, value)?;
    }
    Ok(object.as_seen().upcast())
}
