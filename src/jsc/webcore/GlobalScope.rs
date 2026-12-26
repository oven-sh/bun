//! https://html.spec.whatwg.org/multipage/workers.html#the-global-scope

use core::cell::Cell;

use super::event::{Event, EventType};
use super::event_target::{Change, DefaultMaxListeners, EventTarget, Overrides, Target};
use super::message_port::MessagePortRef;
use crate::bindgen::{Callable, JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result};
use crate::generated_bindgen::event::EventName;
use crate::generated_bindgen::event_target::{OptionsToAdd, OptionsToRemove};
use crate::generated_bindgen::global_scope::js_GlobalScope as js;
use crate::js_object::Writable;
use crate::virtual_machine::VirtualMachine;
use crate::{JSObject, Stopped, WeakDomContext};

#[derive(Default)]
pub struct GlobalScope {
    has_entry_settled: Cell<bool>,
    /// `events.defaultMaxListeners`, if it has been set.
    default_max_listeners: Cell<Option<f64>>,
    has_loaded_worker_threads: Cell<bool>,
}

/// A function that an adapter of `bun:sql` hands to native code when it loads in a realm.
#[derive(Clone, Copy)]
pub enum SqlCallback {
    PostgresResolveQuery,
    PostgresRejectQuery,
    PostgresArrayLiteral,
    MySQLResolveQuery,
    MySQLRejectQuery,
}

type Object<'a> = JsWrapper<'a, GlobalScope>;

static OVERRIDES: Overrides = Overrides {
    did_change_listeners: Some(did_change_listeners),
    is_global_scope: true,
    default_max_listeners: DefaultMaxListeners::Unlimited,
    ..Overrides::NONE
};

fn did_change_listeners<'a>(target: Target<'a>, heap: &JsHeap<'a>, _: Change<'a>) {
    let target = target.payload_guard();
    let awaits_messages = target.has_listeners(heap, EventName::Message);
    if let Some(context) = target.context() {
        context.set_global_scope_awaits_messages(awaits_messages);
    }
    let parent_port = GlobalScope::existing(heap).and_then(|it| js::parent_port(it, heap));
    if let Some(port) = parent_port {
        port.payload_guard()
            .set_global_scope_listens(awaits_messages);
    }
}

impl GlobalScope {
    fn existing<'a>(heap: &JsHeap<'a>) -> Option<Object<'a>> {
        heap.global_scope_object()?.as_wrapper()
    }

    pub(super) fn of<'a>(heap: &JsHeap<'a>) -> Object<'a> {
        Self::existing(heap).unwrap_or_else(|| {
            let this = Self::default().into_js(heap);
            heap.set_global_scope_object(this.as_value());
            this
        })
    }

    // ── events ──

    /// `None` if it has never had a listener.
    pub(super) fn existing_target<'a>(heap: &JsHeap<'a>) -> Option<Target<'a>> {
        js::event_target(Self::existing(heap)?, heap)
    }

    pub(super) fn target<'a>(heap: &JsHeap<'a>) -> Target<'a> {
        let this = Self::of(heap);
        js::event_target(this, heap).unwrap_or_else(|| {
            let target = EventTarget::new(WeakDomContext::of_realm(heap), &OVERRIDES);
            let target = target.into_js(heap);
            js::set_event_target(this, heap, target);
            target
        })
    }

    fn event_handler<'a>(heap: &JsHeap<'a>, name: EventName) -> JsLocal<'a> {
        let handler = |target| EventTarget::event_handler(target, heap, name);
        Self::existing_target(heap).map_or(JsLocal::NULL, handler)
    }

    pub(crate) fn onmessage<'a>(heap: &JsHeap<'a>) -> JsLocal<'a> {
        Self::event_handler(heap, EventName::Message)
    }

    pub(crate) fn set_onmessage<'a>(heap: &JsHeap<'a>, value: JsLocal<'a>) -> Result<'a, ()> {
        EventTarget::set_event_handler(Self::target(heap), heap, EventName::Message, value)
    }

    pub(crate) fn onerror<'a>(heap: &JsHeap<'a>) -> JsLocal<'a> {
        Self::event_handler(heap, EventName::Error)
    }

    pub(crate) fn set_onerror<'a>(heap: &JsHeap<'a>, value: JsLocal<'a>) -> Result<'a, ()> {
        EventTarget::set_event_handler(Self::target(heap), heap, EventName::Error, value)
    }

    pub(super) fn remove_all_event_listeners(heap: &JsHeap<'_>) {
        if let Some(target) = Self::existing_target(heap) {
            EventTarget::remove_all_listeners(target, heap);
        }
    }

    pub(super) fn default_max_listeners(heap: &JsHeap<'_>) -> f64 {
        (Self::existing(heap.default_realm()))
            .and_then(|this| this.payload_guard().default_max_listeners.get())
            .unwrap_or(10.0)
    }

    pub(super) fn set_default_max_listeners(heap: &JsHeap<'_>, count: f64) {
        let this = Self::of(heap.default_realm()).payload_guard();
        this.default_max_listeners.set(Some(count));
    }

    pub(super) fn has_loaded_worker_threads(heap: &JsHeap<'_>) -> bool {
        (Self::existing(heap.default_realm()))
            .is_some_and(|this| this.payload_guard().has_loaded_worker_threads.get())
    }

    pub(super) fn did_load_worker_threads(heap: &JsHeap<'_>) {
        let this = Self::of(heap.default_realm()).payload_guard();
        this.has_loaded_worker_threads.set(true);
    }

    // ── Bun.serve() ──

    /// What `request.params` inherits from. No name of a parameter is found there.
    pub fn request_params_prototype<'a>(heap: &JsHeap<'a>) -> JsLocal<'a, JSObject> {
        let realm = heap.default_realm();
        let this = Self::of(realm);
        js::request_params_prototype(this, realm).unwrap_or_else(|| {
            let root = realm.create_object_without_prototype();
            (root.upcast()).put_to_string_tag(realm, "RequestParams", Writable::Yes);
            let prototype = realm.create_object_with_prototype(root.as_seen().upcast());
            js::set_request_params_prototype(this, realm, prototype.as_seen().upcast());
            prototype.as_seen().upcast()
        })
    }

    // ── bun:sql ──

    /// `None` until the adapter has loaded in the realm.
    pub fn sql_callback<'a>(
        heap: &JsHeap<'a>,
        callback: SqlCallback,
    ) -> Option<JsLocal<'a, JSObject>> {
        let this = Self::existing(heap)?;
        match callback {
            SqlCallback::PostgresResolveQuery => js::postgres_resolve_query(this, heap),
            SqlCallback::PostgresRejectQuery => js::postgres_reject_query(this, heap),
            SqlCallback::PostgresArrayLiteral => js::postgres_array_literal(this, heap),
            SqlCallback::MySQLResolveQuery => js::mysql_resolve_query(this, heap),
            SqlCallback::MySQLRejectQuery => js::mysql_reject_query(this, heap),
        }
    }

    pub fn set_sql_callback<'a>(
        heap: &JsHeap<'a>,
        callback: SqlCallback,
        function: JsLocal<'a, Callable>,
    ) {
        let realm = heap.default_realm();
        let (this, function) = (Self::of(realm), function.upcast());
        match callback {
            SqlCallback::PostgresResolveQuery => {
                js::set_postgres_resolve_query(this, realm, function)
            }
            SqlCallback::PostgresRejectQuery => {
                js::set_postgres_reject_query(this, realm, function)
            }
            SqlCallback::PostgresArrayLiteral => {
                js::set_postgres_array_literal(this, realm, function)
            }
            SqlCallback::MySQLResolveQuery => js::set_mysql_resolve_query(this, realm, function),
            SqlCallback::MySQLRejectQuery => js::set_mysql_reject_query(this, realm, function),
        }
    }

    // ── node:worker_threads ──

    /// The `Map` of `setEnvironmentData()`, of which a new worker gets a clone.
    pub(super) fn environment_data<'a>(heap: &JsHeap<'a>) -> Option<JsLocal<'a>> {
        js::environment_data(Self::existing(heap)?, heap)
    }

    pub(super) fn set_environment_data<'a>(heap: &JsHeap<'a>, data: JsLocal<'a>) {
        js::set_environment_data(Self::of(heap), heap, data);
    }

    pub(crate) fn stdio_ports<'a>(heap: &JsHeap<'a>) -> JsLocal<'a> {
        let ports = Self::existing(heap).and_then(|this| js::stdio_ports(this, heap));
        ports.map_or(JsLocal::UNDEFINED, JsLocal::as_value)
    }

    pub(super) fn set_stdio_ports<'a>(heap: &JsHeap<'a>, ports: JsLocal<'a, JSObject>) {
        js::set_stdio_ports(Self::of(heap), heap, ports);
    }

    pub(super) fn set_parent_port<'a>(heap: &JsHeap<'a>, port: JsWrapper<'a, MessagePortRef>) {
        js::set_parent_port(Self::of(heap), heap, port);
        let has_listeners = Self::existing_target(heap)
            .is_some_and(|it| (it.payload_guard()).has_listeners(heap, EventName::Message));
        port.payload_guard().set_global_scope_listens(has_listeners);
    }

    pub(crate) fn set_entry_evaluated_hook<'a>(heap: &JsHeap<'a>, hook: JsLocal<'a, JSObject>) {
        js::set_entry_evaluated_hook(Self::of(heap), heap, hook);
    }

    pub(crate) fn thread_id(_: &JsHeap<'_>) -> u32 {
        (VirtualMachine::get().worker_ref()).map_or(0, |it| it.thread_id())
    }

    pub(crate) fn is_experimental_web_worker(_: &JsHeap<'_>) -> bool {
        (VirtualMachine::get().worker_ref()).is_some_and(|it| it.options.is_experimental_web_worker)
    }

    pub(super) fn set_error_reporter<'a>(heap: &JsHeap<'a>, reporter: JsLocal<'a, Callable>) {
        js::set_error_reporter(Self::of(heap), heap, reporter);
    }

    /// Whether the parent has been sent `error` as Node's bootstrap sends one that is not caught.
    pub(crate) fn report_like_node<'a>(
        cx: &mut JsScope<'a>,
        error: JsLocal<'a>,
    ) -> core::result::Result<bool, Stopped> {
        let reporter = Self::existing(&cx.heap).and_then(|it| js::error_reporter(it, &cx.heap));
        match reporter.map(|it| it.call(cx, JsLocal::UNDEFINED, &[error])) {
            Some(Err(error)) => {
                let error = error.into_js_error(cx.global());
                cx.catch(error).map(|()| false)
            }
            result => Ok(result.is_some()),
        }
    }

    /// As in Node, `parentPort` delivers nothing while the module that handles its messages is loading.
    pub(super) fn holds_back<'a>(heap: &JsHeap<'a>, port: JsWrapper<'a, MessagePortRef>) -> bool {
        Self::existing(heap).is_some_and(|this| {
            !this.payload_guard().has_entry_settled.get()
                && js::parent_port(this, heap).is_some_and(|it| it.to_js() == port.to_js())
        })
    }

    /// The entry module of the worker has been evaluated, or has failed. What it has thrown is dropped.
    pub(crate) fn entry_settled(cx: &mut JsScope<'_>) -> core::result::Result<(), Stopped> {
        let (heap, this) = (&cx.heap, Self::of(&cx.heap));
        this.payload_guard().has_entry_settled.set(true);
        if let Some(port) = js::parent_port(this, heap) {
            port.payload_guard().start_if_held_back(port, heap);
        }
        let Some(hook) = js::entry_evaluated_hook(this, heap) else {
            return Ok(());
        };
        js::clear_entry_evaluated_hook(this);
        cx.catch(crate::JsError::Thrown)?;
        let Some(hook) = hook.as_value().as_callable() else {
            return Ok(());
        };
        match hook.call(cx, hook, &[]) {
            Ok(_) => Ok(()),
            Err(error) => {
                let error = error.into_js_error(cx.global());
                cx.catch(error)
            }
        }
    }
}

pub(crate) fn add_event_listener<'a>(
    heap: &JsHeap<'a>,
    kind: EventType<'a>,
    listener: Option<JsLocal<'a, JSObject>>,
    options: OptionsToAdd<'a>,
) -> Result<'a, ()> {
    let Some(listener) = listener else {
        return Ok(());
    };
    let target = GlobalScope::target(heap);
    (target.payload_guard()).add_with_options(target, heap, kind, listener, options)
}

pub(crate) fn remove_event_listener<'a>(
    heap: &JsHeap<'a>,
    kind: EventType<'a>,
    listener: Option<JsLocal<'a, JSObject>>,
    options: OptionsToRemove,
) {
    if let Some(target) = GlobalScope::existing_target(heap) {
        (target.payload_guard()).remove_event_listener(target, heap, kind, listener, options);
    }
}

pub(crate) fn dispatch_event<'a>(
    cx: &mut JsScope<'a>,
    event: JsWrapper<'a, Event>,
) -> Result<'a, bool> {
    let target = GlobalScope::target(&cx.heap);
    target.payload_guard().dispatch_event(target, cx, event)
}
