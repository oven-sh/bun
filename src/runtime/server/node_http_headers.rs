//! `req.headers` and `req.rawHeaders` of a `node:http` server.
#![forbid(unsafe_code)]

use core::cell::Cell;

use bun_collections::bit_set::{ArrayBitSet, num_masks_for};
use bun_collections::smallvec::SmallVec;
use bun_core::{EncodedSlice, WTFString, WTFStringImplExt as _};
use bun_http1::request::Field;
use bun_jsc::bindgen::{JsHeap, JsLocal, Result};
use bun_jsc::js_array::ArrayStorage;
use bun_jsc::js_final_object::InlineSlots;
use bun_jsc::js_object::Identifier;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{HTTPHeaderName, JSArray, JSFinalObject, JSObject, JSString};

type Text<'a> = JsLocal<'a, JSString>;

/// For each field the lengths of its name and of its value, the name and the value.
#[derive(Default)]
pub(crate) struct CapturedHeaders {
    bytes: Vec<u8>,
}

impl CapturedHeaders {
    pub(super) fn with_room_for<'r>(fields: impl Iterator<Item = Field<'r>>) -> Self {
        let lengths = fields.map(|field| 8 + field.name.len() + field.value.len());
        Self {
            bytes: Vec::with_capacity(lengths.sum()),
        }
    }

    #[inline]
    pub(super) fn push(&mut self, name: &[u8], value: &[u8]) {
        (self.bytes).extend_from_slice(&(name.len() as u32).to_ne_bytes());
        (self.bytes).extend_from_slice(&(value.len() as u32).to_ne_bytes());
        self.bytes.extend_from_slice(name);
        self.bytes.extend_from_slice(value);
    }

    pub(super) fn is_empty(&self) -> bool {
        self.bytes.is_empty()
    }

    fn fields(&self) -> impl Iterator<Item = Field<'_>> {
        let mut rest = &self.bytes[..];
        core::iter::from_fn(move || {
            let (name_length, after) = rest.split_first_chunk()?;
            let (value_length, after) = after.split_first_chunk()?;
            let (name, after) = after.split_at(u32::from_ne_bytes(*name_length) as usize);
            let (value, after) = after.split_at(u32::from_ne_bytes(*value_length) as usize);
            rest = after;
            Some(Field { name, value })
        })
    }

    /// One property for each field. `None` where `IncomingMessage` makes something else of `rawHeaders`.
    pub(super) fn to_object<'a>(
        &self,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Option<JsLocal<'a, JSObject>>> {
        let remembered = remembered_values();
        let names = self.joined_names();
        if let Some(shape) = heap.shape_for_request_headers(&names) {
            let object = shape.create_blank_object(heap);
            let slots = InlineSlots::of_fresh(object);
            for (Field { name, value }, slot) in self.fields().zip(0..) {
                let value = match HTTPHeaderName::from_bytes(name) {
                    Some(name) => value_of_known(heap, remembered, name, value),
                    None => heap.create_latin1_string(value),
                };
                slots.set(heap, slot, value.as_value());
            }
            return Ok(Some(object.as_seen().upcast()));
        }
        let Some(known_names) = self.find_names_unless_repeated() else {
            return Ok(None);
        };
        let prototype = heap.object_prototype();
        // Requests with different numbers of headers share the structures for their first ones.
        let room = known_names.len().next_multiple_of(8);
        let room = room.min(JSObject::max_inline_capacity() as usize);
        let object = heap.create_object_with_room_for(room);
        for (Field { name, value }, known) in self.fields().zip(known_names) {
            let (name, value) = match known {
                Some(name) => (
                    name.to_js_string(heap).to_identifier(),
                    value_of_known(heap, remembered, name, value),
                ),
                None => {
                    let name = lowercase_identifier(heap, name);
                    if name.is_index() || object.upcast().get_by_identifier(heap, &name).is_some() {
                        return Ok(None);
                    }
                    (name, heap.create_latin1_string(value))
                }
            };
            if !prototype.get_direct_by_identifier(heap, &name).is_empty() {
                return Ok(None);
            }
            (object.upcast()).put_by_identifier(heap, &name, value.as_value())?;
        }
        heap.remember_shape_for_request_headers(&names, object);
        Ok(Some(object.as_seen().upcast()))
    }

    fn joined_names(&self) -> SmallVec<[u8; 256]> {
        let mut names = SmallVec::new();
        for Field { name, .. } in self.fields() {
            names.extend_from_slice(name);
            // No name contains it.
            names.push(b':');
        }
        names
    }

    /// Who repeats a header does so in every request, so it is found out before anything is allocated.
    fn find_names_unless_repeated(&self) -> Option<SmallVec<[Option<HTTPHeaderName>; 32]>> {
        let mut names = SmallVec::new();
        let mut seen = SeenNames::init_empty();
        let mut first_others = SmallVec::<[&[u8]; 8]>::new();
        for Field { name, .. } in self.fields() {
            let known = HTTPHeaderName::from_bytes(name);
            match known {
                Some(HTTPHeaderName::SetCookie) => return None,
                Some(known) if seen.is_set(known as usize) => return None,
                Some(known) => seen.set(known as usize),
                None if first_others.iter().any(|it| it.eq_ignore_ascii_case(name)) => return None,
                None if first_others.len() < first_others.inline_size() => first_others.push(name),
                None => {}
            }
            names.push(known);
        }
        Some(names)
    }

    /// `[name, value, ..]`. It shares the strings that `headers` has.
    pub(super) fn to_array<'a>(
        &self,
        heap: &JsHeap<'a>,
        headers: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        let headers = headers.downcast::<JSFinalObject>().filter(|&it| {
            let slots = InlineSlots::of(it);
            !(slots.range().is_empty() && slots.are_all())
        });
        let existing = |name: Identifier, value: &[u8]| {
            let existing = headers?
                .upcast::<JSObject>()
                .get_direct_by_identifier(heap, &name);
            existing.downcast::<JSString>().filter(|it| {
                let value = EncodedSlice::latin1(value);
                (it.resolved(heap)).is_some_and(|it| it.to_encoded_slice().eq_code_units(value))
            })
        };
        let remembered = remembered_values();
        let storage = ArrayStorage::For(heap.empty_string().as_value());
        let array = heap.create_array_of_holes(self.fields().count() as u32 * 2, storage)?;
        for (Field { name, value }, index) in self.fields().zip((0..).step_by(2)) {
            let known = HTTPHeaderName::from_bytes(name);
            let lowercase = known.map(|it| it.to_js_string(heap));
            let existing = headers.and_then(|_| {
                let identifier = (lowercase.map(JsLocal::to_identifier))
                    .unwrap_or_else(|| lowercase_identifier(heap, name));
                existing(identifier, value)
            });
            let value = match (existing, known) {
                (Some(existing), _) => existing,
                (None, Some(known)) => value_of_known(heap, remembered, known, value),
                (None, None) => heap.create_latin1_string(value),
            };
            let name = match known.zip(lowercase) {
                Some((known, lowercase)) if known.lowercase() == name => lowercase.upcast(),
                _ => heap.create_latin1_string(name),
            };
            array.put_element(heap, index, name.as_value())?;
            array.put_element(heap, index + 1, value.as_value())?;
        }
        Ok(array.as_seen())
    }
}

type SeenNames = ArrayBitSet<{ HTTPHeaderName::COUNT }, { num_masks_for(HTTPHeaderName::COUNT) }>;

fn lowercase_identifier(heap: &JsHeap<'_>, name: &[u8]) -> Identifier {
    debug_assert!(!name.is_empty() && name.is_ascii(), "the parser refuses it");
    let mut lowercase = SmallVec::<[u8; 64]>::from_slice(name);
    lowercase.make_ascii_lowercase();
    Identifier::new(heap, EncodedSlice::latin1(&lowercase))
}

/// These describe a client or a connection, not a request or a user.
const REMEMBERED_NAMES: &[HTTPHeaderName] = {
    use HTTPHeaderName::*;
    &[
        Accept,
        AcceptEncoding,
        AcceptLanguage,
        CacheControl,
        Connection,
        ContentType,
        Host,
        Origin,
        Pragma,
        SecFetchDest,
        SecFetchMode,
        UserAgent,
    ]
};

type RememberedValues = [Cell<Option<WTFString>>; REMEMBERED_NAMES.len()];

/// Where in [`RememberedValues`] the value for a name is, if anywhere.
const SLOTS: [u8; HTTPHeaderName::COUNT] = {
    let (mut slots, mut slot) = ([u8::MAX; HTTPHeaderName::COUNT], 0);
    while slot < REMEMBERED_NAMES.len() {
        slots[REMEMBERED_NAMES[slot] as usize] = slot as u8;
        slot += 1;
    }
    slots
};

fn remembered_values() -> &'static RememberedValues {
    &VirtualMachine::get().rare_data().node_http_header_values
}

fn value_of_known<'a>(
    heap: &JsHeap<'a>,
    remembered: &RememberedValues,
    name: HTTPHeaderName,
    value: &[u8],
) -> Text<'a> {
    const MAX_REMEMBERED_LENGTH: usize = 256;
    let slot = remembered.get(usize::from(SLOTS[name as usize]));
    let Some(slot) = slot.filter(|_| value.len() <= MAX_REMEMBERED_LENGTH) else {
        return heap.create_latin1_string(value);
    };
    let string = match slot.take() {
        Some(last) if last.latin1_slice() == value => last,
        _ => bun_core::handle_oom(WTFString::try_from_latin1(value)),
    };
    slot.set(Some(string.clone()));
    heap.adopt_string(string)
}
