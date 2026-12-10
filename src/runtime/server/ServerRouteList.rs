//! The handlers of the `routes` option of `Bun.serve()`, and the parameters of their paths.
#![forbid(unsafe_code)]

use core::ops::Range;

use bun_core::{EncodedSlice, strings};
use bun_jsc::bindgen::{JsHeap, JsLocal, JsPayload as _, JsWrapper, Result};
use bun_jsc::js_final_object::{InlineSlots, Shape};
use bun_jsc::js_object::Identifier;
use bun_jsc::webcore::GlobalScope;
use bun_jsc::{JSGlobalObject, JSObject, JSValue};
use bun_url::uri_component;
use bun_uws::AnyRequest;

use crate::generated_bindgen::bun_request::js_ServerRouteList as js;

struct Route {
    params: Range<usize>,
    has_shape: bool,
}

#[derive(Default)]
pub(crate) struct ServerRouteList {
    routes: Vec<Route>,
    names: Vec<Identifier>,
    /// For each name, where the router has the value.
    positions: Vec<u16>,
}

type Object<'a> = JsWrapper<'a, ServerRouteList>;

fn can_have_shape(names: &[Identifier]) -> bool {
    let is_repeated = |(index, name): (usize, &Identifier)| {
        (names[..index].iter()).any(|it| it.address() == name.address())
    };
    names.len() < JSObject::max_inline_capacity() as usize
        && !names.iter().any(Identifier::is_index)
        && !names.iter().enumerate().any(is_repeated)
}

impl ServerRouteList {
    fn add(&mut self, heap: &JsHeap<'_>, path: &[u8]) {
        let start = self.names.len();
        let captured = strings::split(path, b"/").filter(|it| it.starts_with(b":"));
        for (position, segment) in captured.enumerate() {
            let name = &segment[strings::last_index_of_char(segment, b':').unwrap_or(0) + 1..];
            if !name.is_empty() {
                (self.names).push(Identifier::new(heap, EncodedSlice::latin1(name)));
                (self.positions).push(u16::try_from(position).unwrap_or(u16::MAX));
            }
        }
        self.routes.push(Route {
            params: start..self.names.len(),
            has_shape: can_have_shape(&self.names[start..]),
        });
    }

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
        let mut list = Self::default();
        for (index, (path, handler)) in (0..).zip(routes) {
            list.add(heap, path);
            handlers.set(heap, index, JsLocal::new(heap, handler));
        }
        let this = list.into_js(heap);
        js::set_handlers(this, heap, handlers);
        js::set_shapes(this, heap, shapes);
        this.to_js()
    }

    pub(super) fn handler<'a>(this: Object<'a>, heap: &JsHeap<'a>, index: u32) -> JsLocal<'a> {
        (js::handlers(this, heap).and_then(|it| it.get(index))).expect("set on creation")
    }

    fn shape<'a>(
        this: Object<'a>,
        heap: &JsHeap<'a>,
        index: u32,
        names: &[Identifier],
    ) -> Shape<'a> {
        let shapes = js::shapes(this, heap).expect("set on creation");
        shapes.get(index).unwrap_or_else(|| {
            let prototype = GlobalScope::request_params_prototype(heap);
            let shape = heap.create_permanent_shape(prototype, names);
            shapes.set(heap, index, shape);
            shape
        })
    }

    pub(super) fn create_params<'a>(
        this: Object<'a>,
        heap: &JsHeap<'a>,
        index: u32,
        request: AnyRequest<'_>,
    ) -> Result<'a, JsLocal<'a, JSObject>> {
        let list = this.payload_guard();
        let Route { params, has_shape } = &list.routes[index as usize];
        if params.is_empty() {
            return Ok(heap.create_object_without_prototype().as_seen().upcast());
        }
        let names = &list.names[params.clone()];
        let values = list.positions[params.clone()].iter().map(|&position| {
            uri_component::decode(request.parameter(position))
                .map(|it| heap.adopt_string(it).as_value())
        });
        if *has_shape {
            let object = Self::shape(this, heap, index, names).create_blank_object(heap);
            let slots = InlineSlots::of_fresh(object);
            for (slot, value) in (0..).zip(values) {
                slots.set(heap, slot, value?);
            }
            return Ok(object.as_seen().upcast());
        }
        let prototype = GlobalScope::request_params_prototype(heap);
        let object = heap.create_object_with_prototype(prototype);
        for (name, value) in names.iter().zip(values) {
            object.upcast().put_by_identifier(heap, name, value?)?;
        }
        Ok(object.as_seen().upcast())
    }
}
