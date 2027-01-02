//! https://dom.spec.whatwg.org/#interface-customevent

use super::event::{Event, EventType, or_null};
use crate::bindgen::{JsHeap, JsLocal, JsStructure, JsWrapper};
use crate::generated_bindgen::event::{CustomEventInit, js_CustomEvent as js};

pub struct CustomEvent;

impl CustomEvent {
    pub(super) fn create<'a>(
        heap: &JsHeap<'a>,
        kind: EventType<'a>,
        detail: JsLocal<'a>,
    ) -> JsWrapper<'a, Self> {
        let this = js::create(heap, Event::untrusted_with_defaults(), Self);
        Event::fill(this.base(), heap, kind);
        js::set_detail(this, heap, or_null(detail));
        this
    }

    pub(crate) fn constructor<'a>(
        heap: &JsHeap<'a>,
        structure: JsStructure<'a, Self>,
        kind: EventType<'a>,
        init: &CustomEventInit<'a>,
    ) -> JsWrapper<'a, Self> {
        let event = Event::untrusted(init.bubbles, init.cancelable, init.composed);
        let this = structure.create(heap, (event, Self));
        Event::fill(this.base(), heap, kind);
        js::set_detail(this, heap, or_null(init.detail));
        this
    }

    pub(crate) fn init_custom_event<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        kind: EventType<'a>,
        bubbles: bool,
        cancelable: bool,
        detail: JsLocal<'a>,
    ) {
        let event = this.base().payload_guard();
        if event.is_being_dispatched() {
            return;
        }
        event.init_event(this.base(), heap, kind, bubbles, cancelable);
        js::set_detail(this, heap, or_null(detail));
    }
}
