//! https://html.spec.whatwg.org/multipage/comms.html#the-messageevent-interface

use bstr::BString;

use super::event::{Event, EventType, or_null};
use super::message_port::MessagePortRef;
use super::transfer_list::{for_each_in_sequence, type_error};
use crate::bindgen::{Error, JsHeap, JsLocal, JsNewTarget, JsScope, JsWrapper, Result, to_js};
use crate::console_object::inspect_single_line;
use crate::generated_bindgen::event::EventName;
use crate::generated_bindgen::message_port::{MessageEventInit, js_MessageEvent as js};
use crate::js_threads::Locker;
use crate::{BuiltinName, JSArray, JSObject, JSString, JsResult, MarkedList};

pub struct MessageEvent;

type Object<'a> = JsWrapper<'a, MessageEvent>;
type Text<'a> = JsLocal<'a, JSString>;
type Port<'a> = JsWrapper<'a, MessagePortRef>;
type Ports<'l, 'a> = MarkedList<'l, JsLocal<'a>>;

impl MessageEvent {
    /// One that native code fires.
    #[inline]
    pub fn create<'a>(heap: &JsHeap<'a>, name: EventName, data: JsLocal<'a>) -> Object<'a> {
        Self::create_of_type(heap, name.to_js_string(heap), data)
    }

    #[inline]
    pub(super) fn create_of_type<'a>(
        heap: &JsHeap<'a>,
        kind: EventType<'a>,
        data: JsLocal<'a>,
    ) -> Object<'a> {
        let this = js::create(heap, Event::trusted(), Self);
        Event::fill(this.base(), heap, kind);
        js::set_data(this, heap, data);
        this
    }

    pub fn set_origin<'a>(this: Object<'a>, heap: &JsHeap<'a>, origin: Text<'a>) {
        js::set_origin(this, heap, origin);
    }

    fn describe<'a>(
        this: Object<'a>,
        heap: &JsHeap<'a>,
        data: JsLocal<'a>,
        origin: Option<Text<'a>>,
        last_event_id: Option<Text<'a>>,
        source: Option<Port<'a>>,
    ) {
        let empty = heap.empty_string();
        js::set_data(this, heap, or_null(data));
        js::set_origin(this, heap, origin.unwrap_or(empty));
        js::set_last_event_id(this, heap, last_event_id.unwrap_or(empty));
        match source {
            Some(source) => js::set_source(this, heap, source),
            None => js::clear_source(this),
        }
    }

    /// Up to the first index that has none.
    pub(super) fn list_ports<'a>(
        realm: &JsHeap<'a>,
        port_at: &dyn Fn(usize) -> Option<JsLocal<'a>>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        let ports = realm.create_array((0..).map_while(port_at), to_js::any)?;
        ports.freeze(realm)?;
        Ok(ports)
    }

    pub(super) fn set_ports<'a>(this: Object<'a>, heap: &JsHeap<'a>, ports: JsLocal<'a, JSArray>) {
        js::set_ports(this, heap, ports);
    }

    /// An empty array is made when it is asked for.
    fn set_listed_ports<'a>(
        this: Object<'a>,
        heap: &JsHeap<'a>,
        ports: Ports<'_, 'a>,
    ) -> Result<'a, ()> {
        if ports.len() > 0 {
            let ports = Self::list_ports(this.realm(heap), &|index| ports.get(index))?;
            let _locker = Locker::cell(this.to_js());
            js::set_ports(this, heap, ports);
        } else {
            let _locker = Locker::cell(this.to_js());
            js::clear_ports(this);
        }
        Ok(())
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        new_target: JsNewTarget<'a, Self>,
        kind: EventType<'a>,
        (init, options): (MessageEventInit<'a>, JsLocal<'a>),
    ) -> Result<'a, Object<'a>> {
        MarkedList::scope(|ports| {
            let mut source = None;
            if let Some(options) = options.downcast::<JSObject>() {
                read_ports(cx, options, ports)?;
                source = read_source(cx, options)?;
            }
            let structure = new_target.structure(cx)?;
            let heap = &cx.heap;
            let event = Event::untrusted(init.bubbles, init.cancelable, init.composed);
            let this = structure.create(heap, (event, Self));
            Event::fill(this.base(), heap, kind);
            let (origin, id) = (init.origin, init.last_event_id);
            Self::describe(this, heap, init.data, origin, id, source);
            Self::set_listed_ports(this, heap, ports)?;
            Ok(this)
        })
    }

    pub(crate) fn get_ports<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        if let Some(ports) = js::ports(this, heap) {
            return Ok(ports);
        }
        let ports = Self::list_ports(this.realm(heap), &|_| None)?;
        let _locker = Locker::cell(this.to_js());
        if let Some(of_another_thread) = js::ports(this, heap) {
            return Ok(of_another_thread);
        }
        js::set_ports(this, heap, ports);
        Ok(ports)
    }

    pub(crate) fn init_message_event<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        kind: EventType<'a>,
        bubbles: bool,
        cancelable: bool,
        data: JsLocal<'a>,
        origin: Option<Text<'a>>,
        last_event_id: Option<Text<'a>>,
        source: JsLocal<'a>,
        listed_ports: JsLocal<'a>,
    ) -> Result<'a, ()> {
        if !source.is_undefined_or_null() && !is_port(source) {
            return Err(type_error(&cx.heap));
        }
        MarkedList::scope(|ports| {
            if !listed_ports.is_undefined() {
                let if_port = |it| is_port(it).then_some(it);
                for_each_in_sequence(cx, listed_ports, if_port, |it| ports.push(it))?;
            }
            let (heap, event) = (&cx.heap, this.base().payload_guard());
            if event.is_being_dispatched() {
                return Ok(());
            }
            event.init_event(this.base(), heap, kind, bubbles, cancelable);
            Self::describe(this, heap, data, origin, last_event_id, source.as_wrapper());
            Self::set_listed_ports(this, heap, ports)
        })
    }
}

fn is_port(value: JsLocal<'_>) -> bool {
    value.as_wrapper::<MessagePortRef>().is_some()
}

#[cold]
fn inspect<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> JsResult<BString> {
    Ok(inspect_single_line(cx.default_realm().global(), value.to_js())?.into())
}

#[cold]
fn not_a_port<'a>(
    cx: &mut JsScope<'a>,
    member: core::fmt::Arguments<'_>,
    value: JsLocal<'a>,
) -> JsResult<Error<'a>> {
    let value = inspect(cx, value)?;
    Ok(cx.heap.type_error(format_args!(
        "MessageEvent constructor: Expected eventInitDict.{member} (\"{value}\") to be an instance of MessagePort."
    )))
}

fn read_ports<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
    ports: Ports<'_, 'a>,
) -> Result<'a, ()> {
    let value = options.get_named(cx, "ports")?;
    if value.is_undefined() {
        return Ok(());
    }
    if let Some(iterable) = value.downcast::<JSObject>()
        && let Some(method) = iterable.get(cx, BuiltinName::iterator)?.as_callable()
    {
        return Ok(iterable.try_for_each_with(cx, method, |cx, item| {
            if !is_port(item) {
                let error = not_a_port(cx, format_args!("ports[{}]", ports.len()), item)?;
                return Err(error.into_js_error(cx.global()));
            }
            ports.push(item);
            Ok(())
        })?);
    }
    let value = inspect(cx, value)?;
    Err(cx.heap.type_error(format_args!(
        "MessageEvent constructor: eventInitDict.ports ({value}) is not iterable."
    )))
}

fn read_source<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, Option<Port<'a>>> {
    let source = options.get_named(cx, "source")?;
    if source.is_undefined_or_null() || is_port(source) {
        return Ok(source.as_wrapper());
    }
    Err(not_a_port(cx, format_args!("source"), source)?)
}
