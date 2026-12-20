//! https://html.spec.whatwg.org/multipage/web-messaging.html#broadcasting-to-other-browsing-contexts

use core::cell::Cell;
use std::rc::{Rc, Weak};
use std::sync::{Arc, LazyLock};

use bun_collections::hashbrown::HashTable;
use bun_collections::smallvec::SmallVec;
use bun_core::WTFStringImplStruct;
use bun_event_loop::ConcurrentTask::ConcurrentTask;
use bun_event_loop::{BoxedTask, ContextId, TaskTag, task_tag};
use bun_ptr::CellExt as _;
use bun_threading::Guarded;

use super::active_object::{ActiveObject, OwnerContext};
use super::envelope::event_for;
use super::event_target::{Change, EventTarget, Overrides, Target};
use super::ordered::Ordered;
use super::structured_clone::{Message, Purpose};
use crate::bindgen::{IntoError as _, JsHeap, JsLocal, JsScope, JsStructure, JsWrapper, Result};
use crate::event_loop::EventLoopKeepAlive;
use crate::generated_bindgen::event::EventName;
use crate::generated_bindgen::message_port::{
    BroadcastChannelForInspect, js_BroadcastChannel as js,
};
use crate::js_object::Inherited;
use crate::virtual_machine::VirtualMachine;
use crate::vm_handle::VmBound;
use crate::{
    DOMExceptionCode, JSGlobalObject, JSString, JsRef, JsResult, Stopped, StringBuilder,
    WeakDomContext,
};

/// Empty once it is closed.
type Member = Arc<VmBound<Cell<Weak<BroadcastChannel>>>>;

/// The open channels of a name, on any thread.
struct Group {
    name: Box<[u16]>,
    hash: u64,
    members: Guarded<Ordered<Member, 2>>,
}

#[derive(Default)]
struct Groups {
    by_name: HashTable<Arc<Group>>,
    next_id: u64,
}

impl Groups {
    const FEW: usize = 64;

    fn find(&self, hash: u64, name: &[u16]) -> Option<&Arc<Group>> {
        self.by_name.find(hash, |it| *it.name == *name)
    }

    fn remove(&mut self, group: &Arc<Group>) {
        if let Ok(found) = (self.by_name).find_entry(group.hash, |it| Arc::ptr_eq(it, group)) {
            found.remove();
        }
        let names = self.by_name.len().max(Self::FEW);
        if self.by_name.capacity() > 8 * names {
            self.by_name.shrink_to(2 * names, |it| it.hash);
        }
    }
}

/// It is locked before a group is.
static GROUPS: LazyLock<Guarded<Groups>> = LazyLock::new(Guarded::default);

struct Membership {
    group: Arc<Group>,
    id: u64,
}

impl Membership {
    fn new(name: &WTFStringImplStruct, channel: Weak<BroadcastChannel>) -> Self {
        let name: Box<[u16]> = match name.is_8bit() {
            true => name.latin1_slice().iter().map(|&it| it.into()).collect(),
            false => name.utf16_slice().into(),
        };
        let hash = bun_wyhash::auto_hash(&name);
        let member = Arc::new(VmBound::new(VirtualMachine::get(), Cell::new(channel)));
        let mut groups = GROUPS.lock();
        let id = groups.next_id;
        groups.next_id += 1;
        let group = groups.find(hash, &name).cloned().unwrap_or_else(|| {
            let group = Arc::new(Group {
                name,
                hash,
                members: Guarded::default(),
            });
            (groups.by_name).insert_unique(hash, Arc::clone(&group), |it| it.hash);
            group
        });
        group.members.lock().push(id, member);
        Self { group, id }
    }

    fn leave(&self) {
        let mut groups = GROUPS.lock();
        let mut members = self.group.members.lock();
        let member = members.remove(self.id);
        if members.is_empty() {
            groups.remove(&self.group);
        }
        drop((members, groups));
        if let Some(channel) = member.as_ref().and_then(|it| it.get(VirtualMachine::get())) {
            channel.take();
        }
    }

    /// A task for each, so that the channels of a thread get one message after the other.
    fn send_to_others(&self, message: Message, has_left: bool) {
        let Group { name, hash, .. } = &*self.group;
        let current = has_left.then(|| GROUPS.lock().find(*hash, name).cloned());
        let current = current.flatten();
        let members = current.as_ref().unwrap_or(&self.group).members.lock();
        let others = members.iter().filter(|(id, _)| *id != self.id);
        let others: SmallVec<[Member; 4]> = others.map(|(_, it)| Arc::clone(it)).collect();
        drop(members);
        if others.is_empty() {
            return;
        }
        let copies = core::iter::repeat_n(Arc::new(message), others.len());
        for (to, message) in others.into_iter().zip(copies) {
            let vm = to.handle().clone();
            let node = ConcurrentTask::default();
            let task = Box::new(BroadcastTask { to, message, node });
            drop(vm.post_intrusive(task, |it| &mut it.node));
        }
    }
}

pub struct BroadcastTask {
    to: Member,
    message: Arc<Message>,
    node: ConcurrentTask,
}

impl BoxedTask for BroadcastTask {
    const TAG: TaskTag = task_tag::BroadcastMessage;
    fn release_unrun(self: Box<Self>) {}
    /// A listener is called in the context of the channel.
    fn context(&self) -> ContextId {
        ContextId::NONE
    }
}

impl BroadcastTask {
    pub fn run(self: Box<Self>, global: &JSGlobalObject) -> JsResult<()> {
        let channel = self.to.get(global.bun_vm());
        let Some(channel) = channel.and_then(|it| it.with_taken(|it| it.upgrade())) else {
            return Ok(());
        };
        let result = (channel.context).with_scope(|cx| channel.dispatch_message(cx, self.message));
        (result.unwrap_or(Ok(()))).map_err(|stopped| stopped.throw(global))
    }
}

pub struct BroadcastChannel {
    context: OwnerContext,
    /// Strong while it is open and has a listener for `message`.
    pub(crate) this_value: JsRef,
    membership: Membership,
    is_closed: Cell<bool>,
    keep_alive: EventLoopKeepAlive,
}

/// What the JS object holds.
pub struct BroadcastChannelRef(Rc<BroadcastChannel>);

impl core::ops::Deref for BroadcastChannelRef {
    type Target = BroadcastChannel;
    #[inline]
    fn deref(&self) -> &BroadcastChannel {
        &self.0
    }
}

type Object<'a> = JsWrapper<'a, BroadcastChannelRef>;

static OVERRIDES: Overrides = Overrides {
    did_change_listeners: Some(did_change_listeners),
    ..Overrides::NONE
};

fn did_change_listeners<'a>(target: Target<'a>, heap: &JsHeap<'a>, _: Change<'a>) {
    if let Some(object) = target.downcast::<BroadcastChannelRef>() {
        let channel = object.payload_guard();
        let has_listener = (target.payload_guard()).has_listeners(heap, EventName::Message);
        (channel.this_value).keep_object_if(|| has_listener && !channel.is_closed.get());
    }
}

impl BroadcastChannel {
    pub(crate) fn is_any_open() -> bool {
        !GROUPS.lock().by_name.is_empty()
    }

    fn dispatch_message(
        &self,
        cx: &mut JsScope<'_>,
        mut message: Arc<Message>,
    ) -> core::result::Result<(), Stopped> {
        let object = self.this_value.try_get();
        let object = object.and_then(|it| JsLocal::new(&cx.heap, it).as_wrapper());
        let Some(object): Option<Object<'_>> = object else {
            return Ok(());
        };
        let data = match Arc::get_mut(&mut message) {
            Some(last) => last.consume(&cx.heap, None),
            None => message.read(&cx.heap),
        };
        drop(message);
        let event = event_for(cx, data)?;
        let stores = js::async_context(object, &cx.heap);
        cx.with_async_context(stores, |cx| EventTarget::fire(object.base(), cx, event))
    }

    pub(crate) fn do_close(&self) {
        if !self.is_closed.replace(true) {
            self.membership.leave();
            self.keep_alive.set_active(false);
            self.this_value.downgrade();
        }
    }
}

impl ActiveObject for BroadcastChannel {
    fn stop(&self) {
        self.do_close();
    }

    fn context_destroyed(&self) {
        self.do_close();
    }
}

impl Drop for BroadcastChannel {
    fn drop(&mut self) {
        // As in Node, whether or not script can reach the channel.
        if self.keep_alive.is_active() {
            (self.context).keep_event_loop_alive_until_stopped(&self.keep_alive);
        }
        self.do_close();
    }
}

impl BroadcastChannel {
    pub(crate) fn constructor<'a>(
        heap: &JsHeap<'a>,
        structure: JsStructure<'a, BroadcastChannelRef>,
        name: JsLocal<'a, JSString>,
    ) -> JsResult<Object<'a>> {
        let (context, characters) = (WeakDomContext::current(heap), name.resolve(heap)?);
        let channel = context.create_active_object(|this, context| Self {
            context,
            this_value: JsRef::empty(),
            membership: Membership::new(&characters, this),
            is_closed: Cell::new(false),
            keep_alive: EventLoopKeepAlive::default(),
        });
        drop(characters);
        channel.keep_alive.set_active(!channel.is_closed.get());
        let target = EventTarget::new(context, &OVERRIDES);
        let this = structure.create(heap, (target, BroadcastChannelRef(channel)));
        this.set_js_ref_weak();
        js::set_name(this, heap, name);
        if let Some(stores) = heap.async_local_stores() {
            js::set_async_context(this, heap, stores);
        }
        Ok(this)
    }

    pub(crate) fn post_message<'a>(
        &self,
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
    ) -> Result<'a, ()> {
        // It is closed a turn of the event loop later.
        if self.context.is_for_module_graph() && self.context.is_stopped() {
            return Ok(());
        }
        if self.is_closed.get() {
            return Err(cx.heap.dom_exception(
                DOMExceptionCode::InvalidStateError,
                format_args!("This BroadcastChannel is closed"),
            ));
        }
        let mut message = Message::empty();
        (message.write(cx, value, Purpose::POST_MESSAGE, None))
            .map_err(|failure| failure.into_error(&cx.heap))?;
        // A getter can have closed it.
        (self.membership).send_to_others(message, self.is_closed.get());
        Ok(())
    }

    pub(crate) fn do_ref<'a>(&self, this: Object<'a>) -> Object<'a> {
        self.keep_alive.set_active(!self.is_closed.get());
        this
    }

    pub(crate) fn do_unref<'a>(&self, this: Object<'a>) -> Object<'a> {
        self.keep_alive.set_active(false);
        this
    }

    pub(crate) fn inspect_custom<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        depth: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a, JSString>> {
        let levels_left = depth.to_js().to_number(cx.global())?;
        if levels_left < 0.0 {
            return Ok(cx.heap.create_latin1_string(b"BroadcastChannel"));
        }
        let options = options.to_object(&cx.heap)?;
        let options = options.copy_enumerable_properties(cx, Inherited::Include)?;
        let depth = match depth.is_undefined_or_null() {
            true => depth,
            false => JsLocal::number(levels_left - 1.0),
        };
        options.set_named(cx, "depth", depth)?;
        let name = js::name(this, &cx.heap).map_or(JsLocal::UNDEFINED, JsLocal::as_value);
        let active = !self.is_closed.get();
        let described = BroadcastChannelForInspect { name, active }.into_js(&cx.heap)?;
        let described = described.to_object(&cx.heap)?;
        let inspected = cx.util_inspect(described, options)?.to_js();
        let mut text = StringBuilder::init();
        text.append_latin1(b"BroadcastChannel ");
        text.append_string(&inspected.to_bun_string(cx.global())?);
        let text = text.to_string(cx.global())?;
        Ok(JsLocal::new(&cx.heap, text).to_string(cx)?)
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
        EventTarget::set_event_handler(this.base(), heap, EventName::Message, value)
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
