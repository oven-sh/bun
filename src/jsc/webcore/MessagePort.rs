//! https://html.spec.whatwg.org/multipage/web-messaging.html#message-ports

use core::cell::{Cell, RefCell};
use std::rc::{Rc, Weak};

use bun_event_loop::{ContextId, Task, TaskTag, Taskable, task_tag};
use bun_ptr::CellExt as _;
use bun_removable_features::removable_body_behind_value;

use super::active_object::{ActiveObject, OwnerContext};
use super::envelope::{Envelope, Queue};
use super::event::Event;
use super::event_target::{Change, EventTarget, Overrides, Target};
use super::global_scope::GlobalScope;
use super::message_pipe::{Closed, End, TransferredPort};
use super::structured_clone::{self, Failure, TransferList, each_in};
use super::transfer_list;
use crate::bindgen::{IntoError as _, JsHeap, JsLocal, JsScope, JsWrapper, Result};
use crate::event_loop::EventLoopKeepAlive;
use crate::generated_bindgen::event::EventName;
use crate::generated_bindgen::message_port::js_MessagePort as js;
use crate::virtual_machine::VirtualMachine;
use crate::{
    JSArrayBuffer, JSGlobalObject, JSValue, JsRef, JsResult, MarkedList, Stopped, WeakDomContext,
};

bitflags::bitflags! {
    #[derive(Clone, Copy)]
    struct Flags: u16 {
        const STARTED = 1 << 0;
        /// By [`GlobalScope::holds_back`].
        const START_HELD_BACK = 1 << 1;
        const DISPATCHING = 1 << 2;
        const CLOSING = 1 << 3;
        /// Closed or transferred.
        const DETACHED = 1 << 4;
        const CLOSE_EVENT_QUEUED = 1 << 5;
        const CLOSE_EVENT_DISPATCHED = 1 << 6;
        const HAS_MESSAGE_LISTENER = 1 << 7;
        const HAS_CLOSE_LISTENER = 1 << 8;
        const UNREFED = 1 << 9;
        /// Only of `parentPort`: the global scope has listeners of messages.
        const GLOBAL_SCOPE_LISTENS = 1 << 10;
    }
}

pub struct MessagePort {
    this: Weak<MessagePort>,
    context: OwnerContext,
    /// Strong while [`must_keep_object`](Self::must_keep_object).
    pub(crate) this_value: JsRef,
    end: End,
    /// What has left the pipe and has not been dispatched.
    taken: RefCell<Queue>,
    flags: Cell<Flags>,
    keep_alive: EventLoopKeepAlive,
    /// From `ref()` to `unref()`, so that it hears of the other end closing once its object is collected.
    kept_by_ref: Cell<Option<Rc<MessagePort>>>,
}

/// What the JS object holds.
pub struct MessagePortRef(Rc<MessagePort>);

impl core::ops::Deref for MessagePortRef {
    type Target = MessagePort;
    #[inline]
    fn deref(&self) -> &MessagePort {
        &self.0
    }
}

type Object<'a> = JsWrapper<'a, MessagePortRef>;
type Completion = core::result::Result<(), Stopped>;

/// Then timers and I/O have their turn.
pub(super) const MESSAGES_PER_TURN: usize = 1024;
/// A listener can go on posting to the port that is closing.
const MIN_MESSAGES_BEFORE_CLOSE: usize = 1000;

static OVERRIDES: Overrides = Overrides {
    did_change_listeners: Some(did_change_listeners),
    dispatch: Some(dispatch_unless_detached),
    ..Overrides::NONE
};

fn did_change_listeners<'a>(target: Target<'a>, heap: &JsHeap<'a>, change: Change<'a>) {
    let Some(object) = target.downcast::<MessagePortRef>() else {
        return;
    };
    let (port, target) = (object.payload_guard(), target.payload_guard());
    let has = |name| target.has_listeners(heap, name);
    port.set(Flags::HAS_MESSAGE_LISTENER, has(EventName::Message));
    port.set(Flags::HAS_CLOSE_LISTENER, has(EventName::Close));
    if let Change::Added(kind) = change
        && !port.has(Flags::DETACHED)
    {
        let is = |name: EventName| kind.atom() == name.to_js_string(heap).atom();
        if is(EventName::Close) {
            port.end.watch_other(&port.this);
        } else if is(EventName::Message) && port.has(Flags::STARTED) {
            port.attach();
        } else if is(EventName::Message) {
            port.start(object, heap);
        }
    }
    port.update_keep_alive();
    port.keep_object_if_needed();
}

fn dispatch_unless_detached<'a>(
    target: Target<'a>,
    cx: &mut JsScope<'a>,
    event: JsWrapper<'a, Event>,
) -> Completion {
    let port = target.downcast::<MessagePortRef>();
    if port.is_none_or(|it| it.payload_guard().has(Flags::DETACHED)) {
        return Ok(());
    }
    EventTarget::fire(target, cx, event)
}

impl MessagePort {
    pub(super) fn create<'a>(heap: &JsHeap<'a>, context: &WeakDomContext, end: End) -> Object<'a> {
        let port = context.create_active_object(|this, context| Self {
            this,
            context,
            this_value: JsRef::empty(),
            end,
            taken: RefCell::default(),
            flags: Cell::new(Flags::empty()),
            keep_alive: EventLoopKeepAlive::default(),
            kept_by_ref: Cell::new(None),
        });
        let target = EventTarget::new(context.clone(), &OVERRIDES);
        let object = js::create(heap, target, MessagePortRef(port));
        object.set_js_ref_weak();
        if let Some(stores) = heap.async_local_stores() {
            js::set_async_context(object, heap, stores);
        }
        object
    }

    #[inline]
    fn has(&self, any_of: Flags) -> bool {
        self.flags.get().intersects(any_of)
    }

    #[inline]
    fn set(&self, flags: Flags, value: bool) {
        let mut all = self.flags.get();
        all.set(flags, value);
        self.flags.set(all);
    }

    #[inline]
    fn is_listening(&self) -> bool {
        self.has(Flags::STARTED)
            && self.has(Flags::HAS_MESSAGE_LISTENER | Flags::GLOBAL_SCOPE_LISTENS)
    }

    /// It cannot be transferred.
    pub(super) fn is_gone(&self) -> bool {
        self.has(Flags::DETACHED | Flags::CLOSING)
    }

    pub(super) fn is_active(&self) -> bool {
        !self.has(Flags::DETACHED) && self.end.is_other_open()
    }

    // ── what it keeps alive ──

    fn object<'a>(&self, heap: &JsHeap<'a>) -> Option<Object<'a>> {
        JsLocal::new(heap, self.this_value.try_get()?).as_wrapper()
    }

    /// A listener can still be called.
    fn must_keep_object(&self) -> bool {
        if self.has(Flags::DETACHED) {
            return self.has(Flags::CLOSE_EVENT_QUEUED);
        }
        if self.has(Flags::HAS_CLOSE_LISTENER) && !self.has(Flags::CLOSE_EVENT_DISPATCHED) {
            return true;
        }
        // In this order: the other end sends its last message, then closes.
        self.has(Flags::HAS_MESSAGE_LISTENER)
            && (self.end.is_other_open()
                || !self.taken.borrow().is_empty()
                || self.end.has_something_to_drain())
    }

    fn keep_object_if_needed(&self) {
        self.this_value.keep_object_if(|| self.must_keep_object());
    }

    /// The collector can be sweeping.
    pub(super) fn release_object_unless_needed(&self) {
        if !self.must_keep_object() {
            self.this_value.downgrade();
        }
    }

    fn update_keep_alive(&self) {
        let is_wanted =
            self.has(Flags::HAS_MESSAGE_LISTENER) || self.kept_by_ref.with_taken(|it| it.is_some());
        (self.keep_alive).set_active(is_wanted && !self.has(Flags::UNREFED));
    }

    pub(crate) fn do_ref(&self) {
        // Nothing would undo it.
        if self.has(Flags::DETACHED) || self.end.is_other_closed_by_request() {
            return;
        }
        self.set(Flags::UNREFED, false);
        self.kept_by_ref.set(self.this.upgrade());
        self.update_keep_alive();
    }

    pub(crate) fn do_unref(&self) {
        self.set(Flags::UNREFED, true);
        self.kept_by_ref.set(None);
        self.update_keep_alive();
    }

    pub(crate) fn has_ref(&self) -> bool {
        self.keep_alive.is_active()
    }

    // ── to receive ──

    fn attach(&self) {
        let has_taken = !self.taken.borrow().is_empty();
        self.end.attach(&self.this, has_taken);
    }

    pub(crate) fn start<'a>(&self, this: Object<'a>, heap: &JsHeap<'a>) {
        if self.has(Flags::STARTED | Flags::DETACHED) {
            return;
        }
        if (self.context.realm(heap)).is_some_and(|realm| GlobalScope::holds_back(realm, this)) {
            return self.set(Flags::START_HELD_BACK, true);
        }
        self.set(Flags::STARTED, true);
        self.attach();
    }

    pub(super) fn start_if_held_back<'a>(&self, this: Object<'a>, heap: &JsHeap<'a>) {
        if self.has(Flags::START_HELD_BACK) {
            self.set(Flags::START_HELD_BACK, false);
            self.start(this, heap);
        }
    }

    /// The global scope of a worker gets the messages of a `parentPort` that has no listener.
    pub(super) fn set_global_scope_listens(&self, listens: bool) {
        self.set(Flags::GLOBAL_SCOPE_LISTENS, listens);
        if listens && self.has(Flags::STARTED) && !self.has(Flags::DETACHED) {
            self.attach();
        }
    }

    fn take_message(&self) -> Option<Envelope> {
        let mut taken = self.taken.borrow_mut();
        if taken.is_empty() {
            self.end.take_all(&mut taken);
        }
        taken.pop_front()
    }

    /// `receiveMessageOnPort()`
    pub(super) fn receive<'a>(
        &self,
        heap: &JsHeap<'a>,
    ) -> Option<structured_clone::Result<JsLocal<'a>>> {
        if self.has(Flags::DETACHED) || self.context.is_destroyed() {
            return None;
        }
        Some(self.take_message()?.into_value(heap, &self.context))
    }

    /// With the microtask checkpoint that follows.
    #[inline]
    fn dispatch_message(&self, cx: &mut JsScope<'_>, envelope: Envelope) -> Completion {
        if self.context.is_realm_running() {
            let Some(object) = self.object(&cx.heap) else {
                envelope.discard();
                return Ok(());
            };
            let event = envelope.into_event(cx, &self.context)?;
            let was_dispatching = self.has(Flags::DISPATCHING);
            self.set(Flags::DISPATCHING, true);
            let is_for_global_scope =
                self.has(Flags::GLOBAL_SCOPE_LISTENS) && !self.has(Flags::HAS_MESSAGE_LISTENER);
            let target = if is_for_global_scope {
                GlobalScope::target(&cx.heap)
            } else {
                object.base()
            };
            let stores = js::async_context(object, &cx.heap);
            let result = cx.with_async_context(stores, |cx| EventTarget::fire(target, cx, event));
            self.set(Flags::DISPATCHING, was_dispatching);
            result?;
        }
        cx.drain_microtasks()
    }

    /// Ends the drain if not.
    #[inline]
    fn has_more_to_drain(&self) -> bool {
        if !self.is_listening() {
            self.end.end_drain();
            return false;
        }
        let mut taken = self.taken.borrow_mut();
        if taken.is_empty() {
            self.end.take_all_or_end_drain(&mut taken);
        }
        !taken.is_empty()
    }

    pub(super) fn drain(&self, go_on_later: impl FnOnce()) -> Completion {
        let result = self.context.with_scope(|cx| {
            let mut budget = MESSAGES_PER_TURN;
            while !self.has(Flags::DETACHED) && self.has_more_to_drain() {
                if budget == 0 {
                    go_on_later();
                    break;
                }
                budget -= 1;
                let next = self.taken.borrow_mut().pop_front();
                next.map_or(Ok(()), |it| self.dispatch_message(cx, it))?;
            }
            Ok(())
        });
        self.keep_object_if_needed();
        result.unwrap_or_else(|| {
            self.end.end_drain();
            Ok(())
        })
    }

    fn dispatch_what_has_arrived(&self, cx: &mut JsScope<'_>) -> Completion {
        if !self.context.is_realm_running() {
            return Ok(());
        }
        let count = self.taken.borrow().len() + self.end.arrived();
        for _ in 0..count.max(MIN_MESSAGES_BEFORE_CLOSE) {
            // Those of a port that stays open wait for the next listener.
            if self.has(Flags::DETACHED) || !(self.has(Flags::CLOSING) || self.is_listening()) {
                break;
            }
            let Some(envelope) = self.take_message() else {
                break;
            };
            self.dispatch_message(cx, envelope)?;
        }
        Ok(())
    }

    // ── to send ──

    fn check_transfer_list(&self, list: TransferList<'_, '_>) -> structured_clone::Result<()> {
        for object in each_in(list) {
            match object.as_wrapper::<MessagePortRef>() {
                Some(port) if core::ptr::eq(Rc::as_ptr(&port.payload_guard().0), self) => {
                    return Err(Failure::PortIsSource);
                }
                Some(port) if port.payload_guard().is_gone() => return Err(Failure::PortIsGone),
                Some(_) => {}
                None if object.downcast::<JSArrayBuffer>().is_some() => {}
                None => return Err(Failure::InvalidTransferable),
            }
        }
        Ok(())
    }

    pub(crate) fn post_message<'a>(
        &self,
        cx: &mut JsScope<'a>,
        message: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let envelope = if options.is_undefined_or_null() {
            Envelope::new(cx, message, None)
        } else {
            MarkedList::scope(|list| {
                transfer_list::read_for_port(cx, options, list)?;
                let list = transfer_list::unless_empty(list);
                let checked = self.check_transfer_list(list);
                Result::Ok(checked.and_then(|()| Envelope::new(cx, message, list)))
            })?
        };
        let envelope = envelope.map_err(|failure| failure.into_error(&cx.heap))?;
        if self.has(Flags::DETACHED) {
            return Ok(());
        }
        if envelope.has_port_entangled_with(&self.end) {
            return Ok(self.close_with_warning(cx)?);
        }
        self.end.send(envelope);
        Ok(())
    }

    #[cold]
    fn close_with_warning(&self, cx: &mut JsScope<'_>) -> Completion {
        let text = |text: &[u8]| cx.heap.create_latin1_string(text).to_js();
        let (warning, kind) = (
            text(b"The target port was posted to itself, and the communication channel was lost"),
            text(b"Warning"),
        );
        let (global, absent) = (cx.default_realm().global(), JSValue::UNDEFINED);
        let warned = global.emit_warning(warning, kind, absent, absent);
        let warned = warned.or_else(|error| cx.catch(error));
        warned.inspect_err(|_| self.close_now())?;
        self.close(cx)
    }

    pub(super) fn disentangle<'a>(this: Object<'a>, heap: &JsHeap<'a>) -> TransferredPort {
        removable_body_behind_value!(MessageChannel, {
            let port = this.payload_guard();
            port.set(Flags::DETACHED, true);
            port.set(Flags::STARTED, false);
            EventTarget::remove_all_listeners(this.base(), heap);
            port.do_unref();
            port.context.leave();
            this.base().payload_guard().leave_context();
            port.end.detach(port.taken.take())
        })
    }

    // ── to close ──

    /// As in Node, a listener that closes the port gets the messages that have arrived.
    fn close(&self, cx: &mut JsScope<'_>) -> Completion {
        if self.is_gone() {
            return Ok(());
        }
        self.set(Flags::CLOSING, true);
        let realm = self
            .context
            .realm(&cx.heap)
            .map(JsHeap::global_object_value);
        let result = match realm.and_then(|it| cx.in_realm_of(it)) {
            Some(cx) if self.has(Flags::DISPATCHING) => self.dispatch_what_has_arrived(cx),
            _ => Ok(()),
        };
        self.close_now();
        result
    }

    /// A static program calls this in the async context of the port that it hands over.
    /// `is_over`: that has been closed or transferred, and has lost its listeners.
    pub(super) fn adopt_static_port<'a>(
        this: Object<'a>,
        heap: &JsHeap<'a>,
        has_told_of_close: bool,
        is_over: bool,
    ) {
        if let Some(stores) = heap.async_local_stores() {
            js::set_async_context(this, heap, stores);
        }
        let port = this.payload_guard();
        port.set(Flags::CLOSE_EVENT_DISPATCHED, has_told_of_close);
        if is_over {
            port.close_end();
        }
        port.keep_object_if_needed();
    }

    /// For a port that a static program has handed over while it was dispatching a message.
    pub(super) fn follow_static_port(&self, is_dispatching: bool, has_begun_to_close: bool) {
        self.set(Flags::DISPATCHING, is_dispatching);
        if !self.has(Flags::DETACHED) {
            self.set(Flags::CLOSING, has_begun_to_close);
        }
    }

    /// False if it was detached.
    fn close_end(&self) -> bool {
        if self.has(Flags::DETACHED) {
            return false;
        }
        self.set(Flags::CLOSING | Flags::DETACHED, true);
        self.end.close(Closed::ByRequest, self.taken.take());
        self.do_unref();
        true
    }

    fn close_now(&self) {
        if !self.close_end() {
            return;
        }
        let vm = VirtualMachine::get();
        if self.context.has_stopped_active_objects() {
            self.remove_all_listeners(JsHeap::from_global(vm.global()));
            return self.keep_object_if_needed();
        }
        self.set(Flags::CLOSE_EVENT_QUEUED, true);
        self.keep_object_if_needed();
        let this = self.this.upgrade().expect("it is borrowed from a ref");
        (vm.event_loop()).enqueue_task(Task::new::<CloseEventTask>(CloseEventTask(this)));
    }

    fn remove_all_listeners(&self, heap: &JsHeap<'_>) {
        if let Some(object) = self.object(heap) {
            EventTarget::remove_all_listeners(object.base(), heap);
        }
    }

    fn dispatch_close_event(&self, cx: &mut JsScope<'_>) -> Completion {
        if self.has(Flags::CLOSE_EVENT_DISPATCHED) {
            return Ok(());
        }
        let object = self.object(&cx.heap);
        self.set(Flags::CLOSE_EVENT_DISPATCHED, true);
        match object {
            Some(object)
                if self.has(Flags::HAS_CLOSE_LISTENER) && self.context.is_realm_running() =>
            {
                let event = Event::create(&cx.heap, EventName::Close);
                let stores = js::async_context(object, &cx.heap);
                cx.with_async_context(stores, |cx| EventTarget::fire(object.base(), cx, event))
            }
            _ => Ok(()),
        }
    }

    pub(super) fn other_closed(&self) -> Completion {
        let result = self.context.with_scope(|cx| {
            let result =
                (self.dispatch_what_has_arrived(cx)).and_then(|()| self.dispatch_close_event(cx));
            self.do_unref();
            self.keep_object_if_needed();
            result
        });
        result.unwrap_or(Ok(()))
    }
}

impl ActiveObject for MessagePort {
    fn stop(&self) {
        self.close_now();
    }

    fn context_destroyed(&self) {
        self.close_end();
        self.release_object_unless_needed();
    }
}

impl Drop for MessagePort {
    fn drop(&mut self) {
        if !self.has(Flags::DETACHED) {
            self.end.close(Closed::Collected, self.taken.take());
        }
    }
}

/// As in Node, a listener that is added after `close()` gets the event.
pub struct CloseEventTask(Rc<MessagePort>);

impl Taskable for CloseEventTask {
    const TAG: TaskTag = task_tag::MessagePortCloseEvent;
    type Payload = Self;
    fn release_unrun(_: Self) {}
    /// A listener is called in the context of the port.
    fn context(_: &Self) -> ContextId {
        ContextId::NONE
    }
}

impl CloseEventTask {
    pub fn run(self, global: &JSGlobalObject) -> JsResult<()> {
        let result = (self.0.context).with_scope(|cx| self.0.dispatch_close_event(cx));
        self.0.remove_all_listeners(JsHeap::from_global(global));
        (result.unwrap_or(Ok(()))).map_err(|stopped| stopped.throw(global))
    }
}

impl Drop for CloseEventTask {
    fn drop(&mut self) {
        self.0.set(Flags::CLOSE_EVENT_QUEUED, false);
        self.0.release_object_unless_needed();
    }
}

impl MessagePort {
    pub(crate) fn do_close(&self, cx: &mut JsScope<'_>) -> Completion {
        self.do_unref();
        self.close(cx)
    }

    pub(crate) fn get_onmessage<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let handler = EventTarget::event_handler(this.base(), heap, EventName::Message);
        Ok(handler)
    }

    pub(crate) fn set_onmessage<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
        value: JsLocal<'a>,
    ) -> Result<'a, ()> {
        EventTarget::set_event_handler(this.base(), heap, EventName::Message, value)?;
        match value.as_callable() {
            Some(_) => self.do_ref(),
            None => self.do_unref(),
        }
        Ok(())
    }

    pub(crate) fn get_onmessageerror<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let handler = EventTarget::event_handler(this.base(), heap, EventName::MessageError);
        Ok(handler)
    }

    pub(crate) fn set_onmessageerror<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
        value: JsLocal<'a>,
    ) -> Result<'a, ()> {
        EventTarget::set_event_handler(this.base(), heap, EventName::MessageError, value)
    }
}
