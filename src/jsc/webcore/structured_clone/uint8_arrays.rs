//! The `Uint8Array`s that a value has in data properties, for `internal/serialization_buffers`. No getter runs.

use super::table::Identities;
use super::value::Kind;
use super::{Result, STEPS_PER_POLL, poll};
use crate::bindgen::{Collection, DirectValue, JsHeap, JsLocal, JsScope, OrdinaryElements};
use crate::js_final_object::Listing;
use crate::js_map::JSMapOrSetIterator;
use crate::js_object::SparseIndices;
use crate::{JSObject, JSType, MarkedList};

#[derive(Default)]
pub(super) struct Scratch {
    identities: Identities,
    slots: Vec<i32>,
}

struct Walk<'s, 'a> {
    /// All that have been reached, which is also the queue.
    objects: MarkedList<'s, JsLocal<'a, JSObject>>,
    scratch: &'s mut Scratch,
}

pub(super) fn find<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    found: MarkedList<'_, JsLocal<'a, JSObject>>,
) -> Result<()> {
    let kept = &super::Scratch::get().uint8_arrays;
    let mut scratch = kept.take()?;
    let count = MarkedList::scope(|objects| {
        let scratch = &mut *scratch;
        let mut walk = Walk { objects, scratch };
        walk.reach(value);
        let mut next = 0;
        while let Some(object) = objects.get(next) {
            cx.heap.check_termination()?;
            match object.to_js().js_type() {
                JSType::Uint8Array => found.push(object),
                _ => walk.members(cx, object)?,
            }
            next += 1;
        }
        Result::Ok(next)
    })?;
    if count.max(scratch.slots.capacity()) <= super::MAX_KEPT_ITEMS {
        scratch.identities.clear();
        kept.put(scratch);
    }
    Ok(())
}

impl<'a> Walk<'_, 'a> {
    #[inline]
    fn reach(&mut self, value: impl Into<DirectValue<'a>>) {
        if let Some(object) = value.into().downcast() {
            self.scratch.identities.find_or_push(self.objects, object);
        }
    }

    fn members(&mut self, cx: &mut JsScope<'a>, object: JsLocal<'a, JSObject>) -> Result<()> {
        let heap = &cx.heap;
        let may_have_names_left = match Kind::of(object) {
            Kind::FinalObject(object) if object.listing() != Listing::None => {
                let slots = &mut self.scratch.slots;
                object.with_enumerable_slots(heap, |all| {
                    slots.extend(all.iter().map(|it| it.slot));
                })?;
                while let Some(slot) = self.scratch.slots.pop() {
                    self.reach(object.slot(slot));
                }
                if object.upcast::<OrdinaryElements>().has_elements() {
                    self.elements(heap, object.upcast(), SparseIndices::Enumerable)?;
                }
                false
            }
            Kind::Array(array) => {
                if !array.holds_numbers() {
                    self.elements(heap, array.upcast(), SparseIndices::All)?;
                }
                array.upcast::<Collection>().may_have_enumerable_names()
            }
            Kind::Map(map) => {
                self.entries(heap, map.entries(heap))?;
                map.upcast::<Collection>().may_have_enumerable_names()
            }
            Kind::Set(set) => {
                self.entries(heap, set.keys(heap))?;
                set.upcast::<Collection>().may_have_enumerable_names()
            }
            _ => object.is_ordinary_data(cx),
        };
        if may_have_names_left {
            self.names(cx, object)?;
        }
        Ok(())
    }

    fn elements(
        &mut self,
        heap: &JsHeap<'a>,
        object: JsLocal<'a, OrdinaryElements>,
        which: SparseIndices,
    ) -> Result<()> {
        let mut sparse = Vec::new();
        object.append_sparse_indices(which, &mut sparse)?;
        for (index, step) in (0..object.end_of_dense_elements()).chain(sparse).zip(0..) {
            poll(heap, step)?;
            self.reach(object.direct_element(index));
        }
        Ok(())
    }

    fn entries(
        &mut self,
        heap: &JsHeap<'a>,
        entries: JsLocal<'a, JSMapOrSetIterator>,
    ) -> Result<()> {
        while let Some(first) = entries.next(heap) {
            heap.check_termination()?;
            let upcoming = entries.upcoming(heap).take(STEPS_PER_POLL as usize);
            for (key, value) in core::iter::once(first).chain(upcoming) {
                self.reach(key);
                if let Some(value) = value {
                    self.reach(value);
                }
            }
        }
        Ok(())
    }

    fn names(&mut self, cx: &mut JsScope<'a>, object: JsLocal<'a, JSObject>) -> Result<()> {
        for (name, step) in object.own_enumerable_names(cx)?.names().iter().zip(0..) {
            poll(&cx.heap, step)?;
            if let Some(value) = object.get_own_data_by_impl(cx, name)? {
                self.reach(value);
            }
        }
        Ok(())
    }
}
