//! https://html.spec.whatwg.org/multipage/webappapis.html#errorevent

use super::event::{Event, EventType, or_null};
use crate::JSString;
use crate::bindgen::{JsHeap, JsLocal, JsStructure, JsWrapper};
use crate::generated_bindgen::event::{ErrorEventInit, EventName, js_ErrorEvent as js};

pub struct ErrorEvent {
    line: u32,
    column: u32,
}

impl ErrorEvent {
    /// One that native code fires.
    pub fn create<'a>(
        heap: &JsHeap<'a>,
        message: JsLocal<'a, JSString>,
        error: JsLocal<'a>,
    ) -> JsWrapper<'a, Event> {
        let this = js::create(heap, Event::trusted(), Self { line: 0, column: 0 });
        Event::fill(this.base(), heap, EventName::Error.to_js_string(heap));
        js::set_message(this, heap, message);
        js::set_error(this, heap, error);
        this.base()
    }

    pub(crate) fn constructor<'a>(
        heap: &JsHeap<'a>,
        structure: JsStructure<'a, Self>,
        kind: EventType<'a>,
        init: &ErrorEventInit<'a>,
    ) -> JsWrapper<'a, Self> {
        let event = Event::untrusted(init.bubbles, init.cancelable, init.composed);
        let (line, column) = (init.lineno, init.colno);
        let this = structure.create(heap, (event, Self { line, column }));
        Event::fill(this.base(), heap, kind);
        let empty = heap.empty_string();
        js::set_message(this, heap, init.message.unwrap_or(empty));
        js::set_filename(this, heap, init.filename.unwrap_or(empty));
        js::set_error(this, heap, or_null(init.error));
        this
    }

    pub(crate) fn get_lineno(&self) -> u32 {
        self.line
    }

    pub(crate) fn get_colno(&self) -> u32 {
        self.column
    }
}
