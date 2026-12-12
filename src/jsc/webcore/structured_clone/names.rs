use core::ops::Range;

use bun_core::{WTFString, WTFStringImplStruct};
use bun_sort::SortByNumber as _;

use super::format::{Aligned, Text, pack};
use super::{Failure, Result};
use crate::bindgen::{DirectValue, JsHeap, JsLocal, JsScope, OrdinaryElements};
use crate::js_final_object::{OtherProperties, OwnProperty};
use crate::js_object::{PropertyNameArray, SparseIndices};
use crate::js_string::TextEncoding;
use crate::{JSCompiledObject, JSFinalObject, JSObject, MarkedList};

/// Property names.
#[derive(Default)]
pub(super) struct Names {
    pub(super) entries: Vec<Name>,
    pub(super) indices: Vec<u32>,
    characters: Vec<u8>,
    long: Vec<WTFString>,
    found: Vec<PropertyNameArray>,
}

#[derive(Clone, Copy)]
pub(super) struct Name {
    /// The characters and zeros. If they do not fit, where they start in `characters`, or the index in `long`.
    place: [u8; 16],
    /// `u8::MAX` if it is in `long`.
    byte_length: u8,
    encoding: TextEncoding,
    pub(super) hash: u32,
    /// As [`OwnProperty::slot`].
    pub(super) slot: i32,
    /// For whoever reads the list. It starts as `u32::MAX`.
    pub(super) note: u32,
}

/// The lengths of the lists in [`Names`].
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) struct Mark {
    entries: u32,
    pub(super) indices: u32,
    characters: u32,
    long: u32,
    found: u32,
}

impl Mark {
    /// To rewind to it removes nothing.
    pub(super) const END: Self = Self {
        entries: u32::MAX,
        indices: u32::MAX,
        characters: u32::MAX,
        long: u32::MAX,
        found: u32::MAX,
    };
}

impl Name {
    /// What [`pack`] makes of it, and its length.
    #[inline]
    pub(super) fn short_latin1(&self) -> Option<(u128, usize)> {
        (self.encoding == TextEncoding::Latin1 && self.byte_length <= 16)
            .then_some((u128::from_le_bytes(self.place), self.byte_length.into()))
    }

    #[inline]
    pub(super) fn is_long(&self) -> bool {
        self.byte_length == u8::MAX
    }
}

/// What it takes to add to [`Names`].
struct Adder<'n> {
    entries: &'n mut Vec<Name>,
    characters: &'n mut Vec<u8>,
    long_count: usize,
}

impl Adder<'_> {
    /// In bytes.
    const MAX_COPIED: usize = 128;

    /// Returns what belongs at the end of `long`.
    fn add<'p>(mut self, all: impl ExactSizeIterator<Item = OwnProperty<'p>>) -> Vec<WTFString> {
        let mut long = Vec::new();
        self.entries.reserve(all.len());
        for OwnProperty { name, slot } in all {
            let (place, byte_length) = match name.byte_slice() {
                short if short.len() <= 16 => (pack(short.into()), short.len() as u8),
                _ => self.keep_aside(name, &mut long),
            };
            self.entries.push(Name {
                place: place.to_le_bytes(),
                byte_length,
                encoding: if name.is_8bit() {
                    TextEncoding::Latin1
                } else {
                    TextEncoding::Utf16
                },
                hash: name.hash(),
                slot,
                note: u32::MAX,
            });
        }
        long
    }

    #[inline(never)]
    fn keep_aside(&mut self, name: &WTFStringImplStruct, long: &mut Vec<WTFString>) -> (u128, u8) {
        let bytes = name.byte_slice();
        if bytes.len() > Self::MAX_COPIED || self.characters.len() > i32::MAX as usize {
            long.push(name.into());
            return ((self.long_count + long.len() - 1) as u128, u8::MAX);
        }
        let start = self.characters.len();
        self.characters.extend_from_slice(bytes);
        (start as u128, bytes.len() as u8)
    }
}

impl Names {
    /// The atom of a name that has not been copied.
    #[inline]
    pub(super) fn long(&self, name: &Name) -> Option<&WTFString> {
        (name.is_long()).then(|| &self.long[u128::from_le_bytes(name.place) as usize])
    }

    #[inline]
    pub(super) fn text<'n>(&'n self, name: &'n Name) -> Text<'n> {
        let (place, length) = (u128::from_le_bytes(name.place) as usize, name.byte_length);
        let bytes = match length {
            ..=16 => &name.place[..length.into()],
            u8::MAX => self.long[place].byte_slice(),
            _ => &self.characters[place..][..length.into()],
        };
        Text::new(bytes, name.encoding)
    }

    #[inline]
    pub(super) fn mark(&self) -> Mark {
        Mark {
            entries: self.entries.len() as u32,
            indices: self.indices.len() as u32,
            characters: self.characters.len() as u32,
            long: self.long.len() as u32,
            found: self.found.len() as u32,
        }
    }

    #[inline]
    pub(super) fn has_atoms_since(&self, mark: Mark) -> bool {
        self.long.len() > mark.long as usize || self.found.len() > mark.found as usize
    }

    #[inline]
    pub(super) fn rewind(&mut self, to: Mark) {
        self.entries.truncate(to.entries as usize);
        self.indices.truncate(to.indices as usize);
        self.characters.truncate(to.characters as usize);
        self.long.truncate(to.long as usize);
        self.found.truncate(to.found as usize);
    }

    #[inline]
    pub(super) fn clear(&mut self) {
        self.entries.clear();
        self.indices.clear();
        self.characters.clear();
        self.long.clear();
        self.found.clear();
    }

    #[inline]
    fn adder(&mut self) -> Adder<'_> {
        Adder {
            entries: &mut self.entries,
            characters: &mut self.characters,
            long_count: self.long.len(),
        }
    }

    #[inline]
    fn added_since(&mut self, start: usize, long: Vec<WTFString>) -> Range<u32> {
        self.long.extend(long);
        start as u32..self.entries.len() as u32
    }

    pub(super) fn add_slots_of<'a>(
        &mut self,
        heap: &JsHeap<'a>,
        object: JsLocal<'a, JSFinalObject>,
    ) -> Result<Range<u32>> {
        let (start, adder) = (self.entries.len(), self.adder());
        let long = object.with_enumerable_slots(heap, |all| adder.add(all.iter().copied()))?;
        Ok(self.added_since(start, long))
    }

    /// `None` if it takes [`add_names_of`](Self::add_names_of).
    pub(super) fn add_fields_of<'a>(
        &mut self,
        heap: &JsHeap<'a>,
        object: JsLocal<'a, JSCompiledObject>,
        values: MarkedList<'_, DirectValue<'a>>,
    ) -> Result<Option<Range<u32>>> {
        let (start, adder) = (self.entries.len(), self.adder());
        let add = |all: &[OwnProperty<'_>]| adder.add(all.iter().copied());
        let long = object.with_enumerable_fields(heap, values, OtherProperties::Skip, add)?;
        Ok(long.map(|long| self.added_since(start, long)))
    }

    pub(super) fn add_names_of<'a>(
        &mut self,
        cx: &mut JsScope<'a>,
        object: JsLocal<'a, JSObject>,
    ) -> Result<Range<u32>> {
        let (start, found) = (self.entries.len(), object.own_enumerable_names(cx)?);
        let all = found.names().iter().zip(0..i32::MAX);
        let long = (self.adder()).add(all.map(|(&name, slot)| OwnProperty { name, slot }));
        if self.entries.len() > start {
            self.found.push(found);
        }
        Ok(self.added_since(start, long))
    }

    /// `name` is from the call of [`add_names_of`](Self::add_names_of) after `before`.
    pub(super) fn get_found_property<'a>(
        &self,
        cx: &mut JsScope<'a>,
        object: JsLocal<'a, JSObject>,
        before: Mark,
        name: &Name,
    ) -> Result<Option<JsLocal<'a>>> {
        let atom = self.found[before.found as usize].names()[name.slot as usize];
        object.get_own_by_impl(cx, atom).map_err(Failure::from)
    }

    pub(super) fn add_indices_of(&mut self, object: JsLocal<'_, JSFinalObject>) -> Result<()> {
        let object = object.upcast::<OrdinaryElements>();
        let dense = 0..object.end_of_dense_elements();
        (self.indices).extend(dense.filter(|&it| !object.direct_element(it).is_empty()));
        self.add_sparse_indices_of(object, SparseIndices::Enumerable)
    }

    /// In order.
    pub(super) fn add_sparse_indices_of(
        &mut self,
        object: JsLocal<'_, OrdinaryElements>,
        which: SparseIndices,
    ) -> Result<()> {
        let start = self.indices.len();
        object.append_sparse_indices(which, &mut self.indices)?;
        self.indices[start..].sort_numbers();
        Ok(())
    }

    pub(super) fn get_own_property<'a>(
        &self,
        cx: &mut JsScope<'a>,
        object: JsLocal<'a, JSObject>,
        name: &Name,
    ) -> Result<Option<JsLocal<'a>>> {
        let value = match self.long(name) {
            Some(atom) => object.get_own_by_impl(cx, atom),
            None => object.get_own(cx, self.text(name).aligned_in(&mut Aligned::new())),
        };
        value.map_err(Failure::from)
    }
}
