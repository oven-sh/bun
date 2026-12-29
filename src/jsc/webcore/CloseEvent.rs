//! https://websockets.spec.whatwg.org/#the-closeevent-interface

use super::event::{Event, EventType};
use crate::JSString;
use crate::bindgen::{JsHeap, JsLocal, JsStructure, JsWrapper};
use crate::generated_bindgen::event::{CloseEventInit, EventName, js_CloseEvent as js};

pub struct CloseEvent {
    was_clean: bool,
    code: u16,
}

impl CloseEvent {
    /// One that native code fires.
    pub fn create<'a>(
        heap: &JsHeap<'a>,
        was_clean: bool,
        code: u16,
        reason: JsLocal<'a, JSString>,
    ) -> JsWrapper<'a, Event> {
        let this = js::create(heap, Event::trusted(), Self { was_clean, code });
        Event::fill(this.base(), heap, EventName::Close.to_js_string(heap));
        js::set_reason(this, heap, reason);
        this.base()
    }

    pub(crate) fn constructor<'a>(
        heap: &JsHeap<'a>,
        structure: JsStructure<'a, Self>,
        kind: EventType<'a>,
        init: &CloseEventInit<'a>,
    ) -> JsWrapper<'a, Self> {
        let event = Event::untrusted(init.bubbles, init.cancelable, init.composed);
        let (was_clean, code) = (init.was_clean, init.code);
        let this = structure.create(heap, (event, Self { was_clean, code }));
        Event::fill(this.base(), heap, kind);
        let reason = init.reason.unwrap_or_else(|| heap.empty_string());
        js::set_reason(this, heap, reason);
        this
    }

    pub(crate) fn get_was_clean(&self) -> bool {
        self.was_clean
    }

    pub(crate) fn get_code(&self) -> u16 {
        self.code
    }
}
