//! https://dom.spec.whatwg.org/#interface-event

use core::cell::Cell;

use super::performance::Performance;
use crate::bindgen::{JsHeap, JsLocal, JsPayload as _, JsStructure, JsWrapper, Result, to_js};
use crate::generated_bindgen::event::{EventInit, EventName, js_CustomEvent, js_Event as js};
use crate::generated_bindgen::message_port::js_MessageEvent;
use crate::{JSArray, JSAtomString, JSObject};

bitflags::bitflags! {
    #[derive(Clone, Copy)]
    struct Flags: u16 {
        const BUBBLES = 1 << 0;
        const CANCELABLE = 1 << 1;
        const COMPOSED = 1 << 2;
        const TRUSTED = 1 << 3;
        const CANCELED = 1 << 4;
        const PROPAGATION_STOPPED = 1 << 5;
        const IMMEDIATE_PROPAGATION_STOPPED = 1 << 6;
        const IN_PASSIVE_LISTENER = 1 << 7;
        const BEING_DISPATCHED = 1 << 8;
        /// `emit()` of `NodeEventTarget` has made it of a value.
        const EMITTED = 1 << 9;
        /// That value is `undefined`, of which the constructor has made `null`.
        const EMITTED_UNDEFINED = 1 << 10;
    }
}

const STOPPED: Flags = Flags::PROPAGATION_STOPPED.union(Flags::IMMEDIATE_PROPAGATION_STOPPED);
const AT_TARGET: u16 = 2;

pub struct Event {
    flags: Cell<Flags>,
    time_stamp: f64,
}

pub(crate) type EventType<'a> = JsLocal<'a, JSAtomString>;

impl Event {
    fn new(flags: Flags) -> Self {
        Self {
            flags: Cell::new(flags),
            time_stamp: Performance::now(),
        }
    }

    /// For one that script creates.
    pub(super) fn untrusted(bubbles: bool, cancelable: bool, composed: bool) -> Self {
        let mut flags = Flags::empty();
        flags.set(Flags::BUBBLES, bubbles);
        flags.set(Flags::CANCELABLE, cancelable);
        flags.set(Flags::COMPOSED, composed);
        Self::new(flags)
    }

    /// For one that script has native code create, with no options.
    pub(super) fn untrusted_with_defaults() -> Self {
        Self::new(Flags::empty())
    }

    /// For one that native code fires.
    pub(super) fn trusted() -> Self {
        Self::new(Flags::TRUSTED)
    }

    /// One that native code fires.
    pub fn create<'a>(heap: &JsHeap<'a>, name: EventName) -> JsWrapper<'a, Self> {
        let this = Self::trusted().into_js(heap);
        Self::fill(this, heap, name.to_js_string(heap));
        this
    }

    /// Follows the creation of an event of any class.
    pub(super) fn fill<'a>(this: JsWrapper<'a, Self>, heap: &JsHeap<'a>, kind: EventType<'a>) {
        js::set_type(this, heap, kind);
    }

    fn has(&self, any_of: Flags) -> bool {
        self.flags.get().intersects(any_of)
    }

    fn set(&self, flags: Flags, value: bool) {
        let mut all = self.flags.get();
        all.set(flags, value);
        self.flags.set(all);
    }

    pub(crate) fn kind<'a>(this: JsWrapper<'a, Self>, heap: &JsHeap<'a>) -> EventType<'a> {
        js::r#type(this, heap).expect("`fill` follows the creation")
    }

    pub(super) fn current_target<'a>(this: JsWrapper<'a, Self>, heap: &JsHeap<'a>) -> JsLocal<'a> {
        js::current_target(this, heap).unwrap_or(JsLocal::NULL)
    }

    pub(super) fn make_cancelable(&self) {
        self.set(Flags::CANCELABLE, true);
    }

    pub(super) fn is_being_dispatched(&self) -> bool {
        self.has(Flags::BEING_DISPATCHED)
    }

    pub(super) fn is_immediate_propagation_stopped(&self) -> bool {
        self.has(Flags::IMMEDIATE_PROPAGATION_STOPPED)
    }

    pub(super) fn set_untrusted(&self) {
        self.set(Flags::TRUSTED, false);
    }

    pub(super) fn set_in_passive_listener(&self, value: bool) {
        self.set(Flags::IN_PASSIVE_LISTENER, value);
    }

    /// `None` once the dispatch is over.
    pub(super) fn set_emitted(&self, value: Option<JsLocal<'_>>) {
        self.set(Flags::EMITTED, value.is_some());
        let is_undefined = value.is_some_and(JsLocal::is_undefined);
        self.set(Flags::EMITTED_UNDEFINED, is_undefined);
    }

    /// What a listener gets that `on()` of `NodeEventTarget` has added.
    pub(super) fn node_value<'a>(this: JsWrapper<'a, Self>, heap: &JsHeap<'a>) -> JsLocal<'a> {
        let state = this.payload_guard();
        let value = if state.has(Flags::EMITTED_UNDEFINED) {
            Some(JsLocal::UNDEFINED)
        } else if !state.has(Flags::TRUSTED | Flags::EMITTED) {
            None
        } else if let Some(message) = this.downcast() {
            js_MessageEvent::data(message, heap)
        } else {
            (this.downcast()).and_then(|it| js_CustomEvent::detail(it, heap))
        };
        value.unwrap_or_else(|| this.as_value().as_value())
    }

    pub(super) fn begin_dispatch<'a>(
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        target: JsLocal<'a, JSObject>,
    ) {
        js::set_target(this, heap, target.as_value());
        js::set_current_target(this, heap, target.as_value());
        this.payload_guard().set(Flags::BEING_DISPATCHED, true);
    }

    pub(super) fn end_dispatch(this: JsWrapper<'_, Self>) {
        js::clear_current_target(this);
        (this.payload_guard()).set(STOPPED | Flags::BEING_DISPATCHED, false);
    }

    pub(crate) fn constructor<'a>(
        heap: &JsHeap<'a>,
        structure: JsStructure<'a, Self>,
        kind: EventType<'a>,
        init: &EventInit,
    ) -> JsWrapper<'a, Self> {
        let event = Self::untrusted(init.bubbles, init.cancelable, init.composed);
        let this = structure.create(heap, event);
        Self::fill(this, heap, kind);
        this
    }

    pub(crate) fn get_is_trusted(&self) -> bool {
        self.has(Flags::TRUSTED)
    }

    pub(crate) fn get_event_phase(&self) -> u16 {
        if self.is_being_dispatched() {
            AT_TARGET
        } else {
            0
        }
    }

    pub(crate) fn get_cancel_bubble(&self) -> bool {
        self.has(STOPPED)
    }

    pub(crate) fn set_cancel_bubble(&self, cancel: bool) {
        if cancel {
            self.stop_propagation();
        }
    }

    pub(crate) fn get_bubbles(&self) -> bool {
        self.has(Flags::BUBBLES)
    }

    pub(crate) fn get_cancelable(&self) -> bool {
        self.has(Flags::CANCELABLE)
    }

    pub(crate) fn get_default_prevented(&self) -> bool {
        self.has(Flags::CANCELED)
    }

    pub(crate) fn get_composed(&self) -> bool {
        self.has(Flags::COMPOSED)
    }

    pub(crate) fn get_time_stamp(&self) -> f64 {
        self.time_stamp
    }

    pub(crate) fn get_return_value(&self) -> bool {
        !self.has(Flags::CANCELED)
    }

    pub(crate) fn set_return_value(&self, value: bool) {
        if !value {
            self.prevent_default();
        }
    }

    pub(crate) fn composed_path<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        let path = (self.is_being_dispatched()).then(|| Self::current_target(this, heap));
        this.realm(heap).create_array(path, to_js::any)
    }

    pub(crate) fn stop_propagation(&self) {
        self.set(Flags::PROPAGATION_STOPPED, true);
    }

    pub(crate) fn stop_immediate_propagation(&self) {
        self.set(Flags::IMMEDIATE_PROPAGATION_STOPPED, true);
    }

    pub(crate) fn prevent_default(&self) {
        if self.has(Flags::CANCELABLE) && !self.has(Flags::IN_PASSIVE_LISTENER) {
            self.set(Flags::CANCELED, true);
        }
    }

    pub(crate) fn init_event<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        kind: EventType<'a>,
        bubbles: bool,
        cancelable: bool,
    ) {
        if self.is_being_dispatched() {
            return;
        }
        self.set(STOPPED | Flags::CANCELED | Flags::TRUSTED, false);
        self.set(Flags::BUBBLES, bubbles);
        self.set(Flags::CANCELABLE, cancelable);
        js::clear_target(this);
        js::set_type(this, heap, kind);
    }
}

/// What a member of type `any` is that defaults to `null`.
pub(super) fn or_null(value: JsLocal<'_>) -> JsLocal<'_> {
    if value.is_undefined() {
        JsLocal::NULL
    } else {
        value
    }
}
