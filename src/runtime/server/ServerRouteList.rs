//! The handlers of the `routes` option of `Bun.serve()`, and the parameters of their paths.
#![forbid(unsafe_code)]

use bun_collections::smallvec::SmallVec;
use bun_core::{EncodedSlice, strings};
use bun_jsc::bindgen::{JsHeap, JsLocal, JsPayload as _, JsWrapper, Result};
use bun_jsc::js_final_object::{InlineSlots, Shape};
use bun_jsc::js_object::Identifier;
use bun_jsc::webcore::GlobalScope;
use bun_jsc::{JSGlobalObject, JSObject, JSValue};
use bun_url::uri_component;
use bun_uws::AnyRequest;

use crate::generated_bindgen::bun_request::js_ServerRouteList as js;

pub(crate) struct ServerRouteList {
    /// For each segment that the router captures. `/:` has none.
    names: Box<[Option<Identifier>]>,
    /// For each route, where its names end.
    ends: Box<[u32]>,
}

type Object<'a> = JsWrapper<'a, ServerRouteList>;

fn names_in<'p>(path: &'p [u8]) -> impl Iterator<Item = &'p [u8]> {
    (strings::split(path, b"/").filter(|it| it.starts_with(b":")))
        .map(|it| &it[strings::last_index_of_char(it, b':').unwrap_or(0) + 1..])
}

fn can_have_shape(names: &[Option<Identifier>]) -> bool {
    let names = names.iter().flatten();
    let is_repeated = |(index, name): (usize, &Identifier)| {
        (names.clone().take(index)).any(|it| it.address() == name.address())
    };
    names.clone().count() < JSObject::max_inline_capacity() as usize
        && !names.clone().any(Identifier::is_index)
        && !names.clone().enumerate().any(is_repeated)
}

impl ServerRouteList {
    pub(super) fn create<'p>(
        global: &JSGlobalObject,
        routes: impl ExactSizeIterator<Item = (&'p [u8], JSValue)>,
    ) -> JSValue {
        let (heap, count) = (JsHeap::from_global(global), routes.len() as u32);
        let (Some(handlers), Some(shapes)) = (
            heap.try_create_slots(count),
            heap.try_create_hidden_slots(count),
        ) else {
            bun_core::out_of_memory()
        };
        let (mut names, mut ends) = (Vec::new(), Vec::with_capacity(routes.len()));
        for (index, (path, handler)) in (0..).zip(routes) {
            names.extend(names_in(path).map(|name| {
                (!name.is_empty()).then(|| Identifier::new(heap, EncodedSlice::latin1(name)))
            }));
            ends.push(names.len() as u32);
            handlers.set(heap, index, JsLocal::new(heap, handler));
        }
        let (names, ends) = (names.into_boxed_slice(), ends.into_boxed_slice());
        let this = Self { names, ends }.into_js(heap);
        js::set_handlers(this, heap, handlers);
        js::set_shapes(this, heap, shapes);
        this.to_js()
    }

    pub(super) fn handler<'a>(this: Object<'a>, heap: &JsHeap<'a>, index: u32) -> JsLocal<'a> {
        (js::handlers(this, heap).and_then(|it| it.get(index))).expect("set on creation")
    }

    fn names(&self, index: u32) -> &[Option<Identifier>] {
        let start = index.checked_sub(1).map_or(0, |it| self.ends[it as usize]);
        &self.names[start as usize..self.ends[index as usize] as usize]
    }

    fn shape<'a>(
        this: Object<'a>,
        heap: &JsHeap<'a>,
        index: u32,
        names: &[Option<Identifier>],
    ) -> Option<Shape<'a>> {
        let shapes = js::shapes(this, heap).expect("set on creation");
        shapes.get(index).or_else(|| {
            can_have_shape(names).then(|| {
                let names: SmallVec<[_; 8]> = names.iter().flatten().cloned().collect();
                let prototype = GlobalScope::request_params_prototype(heap);
                let shape = heap.create_permanent_shape(prototype, &names);
                shapes.set(heap, index, shape);
                shape
            })
        })
    }

    pub(super) fn create_params<'a>(
        this: Object<'a>,
        heap: &JsHeap<'a>,
        index: u32,
        request: AnyRequest<'_>,
    ) -> Result<'a, JsLocal<'a, JSObject>> {
        let list = this.payload_guard();
        let names = list.names(index);
        if names.iter().all(Option::is_none) {
            return Ok(heap.create_object_without_prototype().as_seen().upcast());
        }
        let params = names.iter().enumerate().filter_map(|(position, name)| {
            let (name, position) = (name.as_ref()?, u16::try_from(position).unwrap_or(u16::MAX));
            let value = uri_component::decode(request.parameter(position));
            Some((name, value.map(|it| heap.adopt_string(it).as_value())))
        });
        if let Some(shape) = Self::shape(this, heap, index, names) {
            let object = shape.create_blank_object(heap);
            let slots = InlineSlots::of_fresh(object);
            for (slot, (_, value)) in (0..).zip(params) {
                slots.set(heap, slot, value?);
            }
            return Ok(object.as_seen().upcast());
        }
        let prototype = GlobalScope::request_params_prototype(heap);
        let object = heap.create_object_with_prototype(prototype);
        for (name, value) in params {
            object.upcast().put_by_identifier(heap, name, value?)?;
        }
        Ok(object.as_seen().upcast())
    }
}
