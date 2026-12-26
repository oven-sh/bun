//! https://dom.spec.whatwg.org/#interface-eventtarget

use core::cell::{Cell, OnceCell, RefCell};
use core::num::NonZeroUsize;
use core::sync::atomic::Ordering;

use bun_collections::smallvec::SmallVec;
use bun_core::WTFString;
use bun_core::node_module_flags::pretends_to_be_node;
use bun_ptr::CellExt as _;

use super::abort_signal::{AbortSignalRef, ListenerRemoval};
use super::custom_event::CustomEvent;
use super::event::{Event, EventType, or_null};
use super::global_scope::GlobalScope;
use super::message_event::MessageEvent;
use super::message_port::MessagePortRef;
use super::ordered::{Cursor, Ordered};
use crate::bindgen::{
    Callable, Error, JsHeap, JsHidden, JsLocal, JsScope, JsStructure, JsWrapper, PropertyKey,
    Result, Slots, to_js,
};
use crate::bun_string_jsc::{ErrorKind, error_instance};
use crate::generated_bindgen::event::EventName;
use crate::generated_bindgen::event_target::{
    Bun__EventTarget__reportRejection, Bun__EventTarget__reportRejectionOnNextTick,
    ListenerForInspector, ListenerToAdd, OptionsToAdd, OptionsToRemove, js_EventTarget as js,
    js_NodeEventTarget,
};
use crate::js_function::{CreateJSFunctionOptions, ImplementationVisibility};
use crate::js_object::Enumerable;
use crate::virtual_machine::isBunTest;
use crate::virtual_machine_exports::report_unhandled_error;
use crate::{
    BuiltinName, ErrorCode, JSArray, JSFunction, JSObject, JSValue, JsError, JsResult, Stopped,
    StringBuilder, WeakDomContext,
};

pub struct EventTarget {
    /// The one it was created in.
    context: Cell<WeakDomContext>,
    overrides: &'static Overrides,
    listeners: OnceCell<Box<Listeners>>,
}

pub type Target<'a> = JsWrapper<'a, EventTarget>;
type Callback<'a> = JsLocal<'a, JSObject>;

/// What a subclass does differently.
pub struct Overrides {
    pub did_change_listeners: Option<for<'a> fn(Target<'a>, &JsHeap<'a>, Change<'a>)>,
    /// In place of [`EventTarget::fire`].
    pub dispatch: Option<Dispatch>,
    /// Script sees the global object in its place.
    pub is_global_scope: bool,
    pub default_max_listeners: DefaultMaxListeners,
    /// Node's `util.inspect(target, { depth: -1 })`, which a warning quotes, prints `[Name]`.
    pub has_bracketed_name: bool,
}

#[derive(Clone, Copy)]
pub enum DefaultMaxListeners {
    /// `events.defaultMaxListeners`
    FromEventsModule,
    Unlimited,
}

pub type Dispatch = for<'a> fn(
    Target<'a>,
    &mut JsScope<'a>,
    JsWrapper<'a, Event>,
) -> core::result::Result<(), Stopped>;

impl Overrides {
    pub const NONE: Self = Self {
        did_change_listeners: None,
        dispatch: None,
        is_global_scope: false,
        default_max_listeners: DefaultMaxListeners::FromEventsModule,
        has_bracketed_name: false,
    };
}

#[derive(Clone, Copy)]
pub enum Change<'a> {
    Added(EventType<'a>),
    Removed,
}

bitflags::bitflags! {
    #[derive(Clone, Copy, PartialEq, Eq)]
    struct Flags: u8 {
        const CAPTURE = 1 << 0;
        /// An event handler: `onabort`.
        const ATTRIBUTE = 1 << 1;
        const ONCE = 1 << 2;
        const PASSIVE = 1 << 3;
        const RESISTS_STOP_PROPAGATION = 1 << 4;
        /// Node's `kWeakHandler`: another object keeps the callback alive, and the slot has an ephemeron.
        const WEAK = 1 << 5;
        /// It gets [`Event::node_value`] in place of the event.
        const NODE_STYLE = 1 << 6;
    }
}

struct Listener {
    /// The address of the callback. That of a `WEAK` one can be another object's until `remove_collected`.
    callback: NonZeroUsize,
    slot: Slot,
    flags: Flags,
    _removal: Option<ListenerRemoval>,
}

struct Group {
    kind: WTFString,
    /// Not empty.
    listeners: Ordered<Listener, 1>,
}

impl Group {
    fn is_for(&self, atom: usize) -> bool {
        self.kind.get() as usize == atom
    }

    /// `flags` are those that tell two listeners apart.
    fn find(&self, callback: Callback<'_>, flags: Flags) -> Option<u64> {
        let (id, _) = self.listeners.iter().find(|(_, it)| {
            it.callback.get() == callback.address()
                && it.flags & (Flags::CAPTURE | Flags::ATTRIBUTE) == flags
        })?;
        Some(id)
    }
}

/// Where the object keeps a value: 0 is `firstKept`, the others are in `otherKept`.
#[derive(Clone, Copy)]
pub(super) struct Slot(u32);

#[derive(Default)]
struct Listeners {
    groups: RefCell<SmallVec<[Group; 1]>>,
    next_id: Cell<u64>,
    /// The default is taken when it is first needed.
    max: Cell<Option<f64>>,
    has_warned_max_listeners: Cell<bool>,
    has_had_capture: Cell<bool>,
    has_had_weak: Cell<bool>,
    first_is_taken: Cell<bool>,
    others_taken: Cell<u32>,
    /// An index in `otherKept`. What is there is the index of the next free one, or nothing if none from here on has been used.
    first_free: Cell<u32>,
}

const FEW_SLOTS: u32 = 4;

/// How far a dispatch has got.
#[derive(Default)]
pub(super) struct Progress {
    capture: Option<Cursor>,
    bubble: Option<Cursor>,
    is_propagation_stopped: bool,
}

impl Progress {
    /// It does not get to those that are added from now on.
    pub(super) fn end_with_listeners_of(&mut self, target: Option<Target<'_>>) {
        let next_id = |it: Target<'_>| Some(it.payload_guard().listeners.get()?.next_id.get());
        let end = target.and_then(next_id).unwrap_or(0);
        let end_of_capture = if self.bubble.is_some() { 0 } else { end };
        (self.capture).get_or_insert_with(|| Cursor::up_to(end_of_capture));
        self.bubble.get_or_insert_with(|| Cursor::up_to(end));
    }
}

impl Listeners {
    fn position(&self, atom: usize) -> Option<usize> {
        self.groups.borrow().iter().position(|it| it.is_for(atom))
    }

    fn with_group<R>(&self, atom: usize, f: impl FnOnce(&mut Group) -> Option<R>) -> Option<R> {
        let group = self.position(atom)?;
        f(&mut self.groups.borrow_mut()[group])
    }

    /// `group` is where the group for `atom` has been, and then where it is. `true`: it is the last of its group.
    fn next(
        &self,
        atom: usize,
        group: &mut usize,
        cursor: &mut Cursor,
    ) -> Option<(u64, Slot, Flags, bool)> {
        let groups = self.groups.borrow();
        if !groups.get(*group).is_some_and(|it| it.is_for(atom)) {
            *group = self.position(atom)?;
        }
        let listeners = &groups[*group].listeners;
        let (id, listener) = listeners.next(cursor)?;
        Some((id, listener.slot, listener.flags, listeners.ends_at(cursor)))
    }

    /// It is in none of the groups before `first`. With its group, if that is empty now.
    fn remove(&self, first: usize, id: u64) -> Option<(Option<Group>, Listener)> {
        let mut groups = self.groups.borrow_mut();
        let (index, removed) = (groups.iter_mut().enumerate().skip(first))
            .find_map(|(index, group)| Some((index, group.listeners.remove(id)?)))?;
        let is_empty = groups[index].listeners.is_empty();
        Some((is_empty.then(|| groups.remove(index)), removed))
    }
}

impl EventTarget {
    pub fn new(context: WeakDomContext, overrides: &'static Overrides) -> Self {
        Self {
            context: Cell::new(context),
            overrides,
            listeners: OnceCell::new(),
        }
    }

    pub(crate) fn in_realm(heap: &JsHeap<'_>) -> Self {
        Self::new(WeakDomContext::of_realm(heap), &Overrides::NONE)
    }

    /// `None` once it is destroyed.
    pub fn context(&self) -> Option<WeakDomContext> {
        let context = self.context.with_taken(|it| it.clone());
        (!context.is_destroyed()).then_some(context)
    }

    /// As if it had been destroyed.
    pub(super) fn leave_context(&self) {
        self.context.take();
    }

    fn as_seen_by_script<'a>(&self, this: Target<'a>, heap: &JsHeap<'a>) -> JsLocal<'a, JSObject> {
        if self.overrides.is_global_scope {
            this.realm(heap).global_this_value()
        } else {
            this.as_value()
        }
    }

    fn listeners(&self) -> &Listeners {
        self.listeners.get_or_init(Box::default)
    }

    fn count(&self, kind: EventType<'_>) -> usize {
        (self.listeners.get())
            .and_then(|it| it.with_group(kind.atom(), |group| Some(group.listeners.len())))
            .unwrap_or(0)
    }

    pub fn has_listeners(&self, heap: &JsHeap<'_>, name: EventName) -> bool {
        self.count(name.to_js_string(heap)) > 0
    }

    pub(super) fn has_strong_listeners(&self, heap: &JsHeap<'_>, name: EventName) -> bool {
        let is_strong = |(_, it): (u64, &Listener)| !it.flags.contains(Flags::WEAK);
        let find = |group: &mut Group| Some(group.listeners.iter().any(is_strong));
        (self.listeners.get())
            .and_then(|it| it.with_group(name.to_js_string(heap).atom(), find))
            .unwrap_or(false)
    }

    /// 0 is no limit.
    fn max_listeners(&self, heap: &JsHeap<'_>) -> f64 {
        let max = &self.listeners().max;
        let value = (max.get()).unwrap_or_else(|| match self.overrides.default_max_listeners {
            DefaultMaxListeners::FromEventsModule => GlobalScope::default_max_listeners(heap),
            DefaultMaxListeners::Unlimited => 0.0,
        });
        max.set(Some(value));
        value
    }

    // ── values that the object keeps alive ──

    pub(super) fn keep<'a>(
        this: Target<'a>,
        heap: &JsHeap<'a>,
        value: Callback<'a>,
    ) -> Result<'a, Slot> {
        let target = this.payload_guard();
        let listeners = target.listeners();
        if !listeners.first_is_taken.replace(true) {
            js::set_first_kept(this, heap, value.as_value());
            return Ok(Slot(0));
        }
        let index = listeners.first_free.get();
        let slots = match js::other_kept(this, heap) {
            Some(slots) if index < slots.count() => slots,
            full => Self::grow(this, heap, full)?,
        };
        let next = slots.get(index).and_then(JsLocal::as_int32);
        (listeners.first_free).set(next.map_or(index + 1, i32::cast_unsigned));
        listeners.others_taken.update(|it| it + 1);
        slots.set(heap, index, value.as_value());
        Ok(Slot(index + 1))
    }

    #[cold]
    fn grow<'a>(
        this: Target<'a>,
        heap: &JsHeap<'a>,
        full: Option<JsHidden<'a, Slots<JSValue>>>,
    ) -> Result<'a, JsHidden<'a, Slots<JSValue>>> {
        let count = full.map_or(0, JsHidden::count);
        let slots = heap.try_create_slots((count * 2).max(FEW_SLOTS));
        let slots = slots.ok_or(bun_alloc::AllocError)?;
        for index in 0..count {
            if let Some(value) = full.and_then(|it| it.get(index)) {
                slots.set(heap, index, value);
            }
        }
        js::set_other_kept(this, heap, slots);
        Ok(slots)
    }

    pub(super) fn kept<'a>(
        this: Target<'a>,
        heap: &JsHeap<'a>,
        slot: Slot,
    ) -> Option<Callback<'a>> {
        match slot.0.checked_sub(1) {
            None => js::first_kept(this, heap),
            Some(index) => js::other_kept(this, heap)?.get(index),
        }?
        .downcast()
    }

    /// `None` if it is weak and has been collected.
    #[inline]
    fn callback<'a>(
        this: Target<'a>,
        heap: &JsHeap<'a>,
        slot: Slot,
        flags: Flags,
    ) -> Option<Callback<'a>> {
        let kept = Self::kept(this, heap, slot)?;
        if flags.contains(Flags::WEAK) {
            return heap.value_of_ephemeron(kept);
        }
        Some(kept)
    }

    fn keep_instead<'a>(this: Target<'a>, heap: &JsHeap<'a>, slot: Slot, value: Callback<'a>) {
        let Some(index) = slot.0.checked_sub(1) else {
            return js::set_first_kept(this, heap, value.as_value());
        };
        if let Some(slots) = js::other_kept(this, heap) {
            slots.set(heap, index, value.as_value());
        }
    }

    pub(super) fn release<'a>(this: Target<'a>, heap: &JsHeap<'a>, slot: Slot) {
        let target = this.payload_guard();
        let listeners = target.listeners();
        let Some(index) = slot.0.checked_sub(1) else {
            listeners.first_is_taken.set(false);
            return js::clear_first_kept(this);
        };
        let Some(slots) = js::other_kept(this, heap) else {
            return;
        };
        listeners.others_taken.update(|it| it - 1);
        if listeners.others_taken.get() == 0 && slots.count() > FEW_SLOTS {
            listeners.first_free.set(0);
            return js::clear_other_kept(this);
        }
        let next = listeners.first_free.replace(index);
        slots.set(heap, index, JsLocal::int32(next.cast_signed()));
    }

    // ── listeners ──

    fn did_change<'a>(&self, this: Target<'a>, heap: &JsHeap<'a>, change: Change<'a>) {
        if let Some(did_change) = self.overrides.did_change_listeners {
            did_change(this, heap, change);
        }
    }

    fn add<'a>(
        &self,
        this: Target<'a>,
        heap: &JsHeap<'a>,
        kind: EventType<'a>,
        callback: Callback<'a>,
        flags: Flags,
        signal: Option<JsWrapper<'a, AbortSignalRef>>,
        weak_owner: Option<JsLocal<'a, JSObject>>,
    ) -> Result<'a, ()> {
        let signal = signal.map(JsWrapper::payload_guard);
        if signal.as_ref().is_some_and(|it| it.aborted()) {
            return Ok(());
        }
        self.remove_collected(this, heap);
        let listeners = self.listeners();
        let identity = flags & (Flags::CAPTURE | Flags::ATTRIBUTE);
        let group = listeners.position(kind.atom());
        let same = group.and_then(|it| listeners.groups.borrow()[it].find(callback, identity));
        let (None, Some(address)) = (same, NonZeroUsize::new(callback.address())) else {
            return Ok(());
        };
        let (kept, flags) = match weak_owner {
            None => (callback, flags),
            Some(owner) => {
                listeners.has_had_weak.set(true);
                (heap.create_ephemeron(owner, callback), flags | Flags::WEAK)
            }
        };
        let slot = Self::keep(this, heap, kept)?;
        let id = listeners.next_id.replace(listeners.next_id.get() + 1);
        let listener = Listener {
            callback: address,
            slot,
            flags,
            _removal: signal.map(|it| it.remove_listener_when_aborted(heap, this, id)),
        };
        if flags.contains(Flags::CAPTURE) {
            listeners.has_had_capture.set(true);
        }
        let mut groups = listeners.groups.borrow_mut();
        if let Some(group) = group {
            groups[group].listeners.push(id, listener);
        } else {
            let mut listeners = Ordered::default();
            listeners.push(id, listener);
            let kind = kind.to_atom();
            groups.push(Group { kind, listeners });
        }
        drop(groups);
        self.did_change(this, heap, Change::Added(kind));
        Ok(())
    }

    pub(super) fn remove<'a>(&self, this: Target<'a>, heap: &JsHeap<'a>, id: u64) {
        self.remove_from(this, heap, 0, id);
    }

    fn remove_from<'a>(&self, this: Target<'a>, heap: &JsHeap<'a>, group: usize, id: u64) {
        // To release the name of the group can run the finalizer of an addon, so that comes last.
        if let Some((_group, removed)) = self.listeners.get().and_then(|it| it.remove(group, id)) {
            Self::release(this, heap, removed.slot);
            self.did_change(this, heap, Change::Removed);
        }
    }

    #[cold]
    fn remove_if<'a>(
        &self,
        this: Target<'a>,
        heap: &JsHeap<'a>,
        condition: &dyn Fn(&Group, &Listener) -> bool,
    ) {
        let Some(listeners) = self.listeners.get() else {
            return;
        };
        let mut ids = Vec::new();
        for group in listeners.groups.borrow().iter() {
            let found = group.listeners.iter().filter(|it| condition(group, it.1));
            ids.extend(found.map(|it| it.0));
        }
        for id in ids {
            self.remove(this, heap, id);
        }
    }

    #[inline]
    fn remove_collected<'a>(&self, this: Target<'a>, heap: &JsHeap<'a>) {
        if self.listeners.get().is_some_and(|it| it.has_had_weak.get()) {
            self.remove_if(this, heap, &|_, it| {
                Self::callback(this, heap, it.slot, it.flags).is_none()
            });
        }
    }

    pub fn remove_all_listeners<'a>(this: Target<'a>, heap: &JsHeap<'a>) {
        let target = this.payload_guard();
        let Some(groups) = target.listeners.get().map(|it| it.groups.take()) else {
            return;
        };
        if groups.is_empty() {
            return;
        }
        for listener in groups.into_iter().flat_map(|it| it.listeners.into_values()) {
            Self::release(this, heap, listener.slot);
        }
        target.did_change(this, heap, Change::Removed);
    }

    fn find_event_handler(&self, kind: EventType<'_>) -> Option<(u64, Slot)> {
        self.listeners.get()?.with_group(kind.atom(), |group| {
            let mut listeners = group.listeners.iter();
            let (id, found) = listeners.find(|(_, it)| it.flags.contains(Flags::ATTRIBUTE))?;
            Some((id, found.slot))
        })
    }

    /// The getter of `on<name>`.
    pub fn event_handler<'a>(this: Target<'a>, heap: &JsHeap<'a>, name: EventName) -> JsLocal<'a> {
        let target = this.payload_guard();
        (target.find_event_handler(name.to_js_string(heap)))
            .filter(|_| target.context().is_some())
            .and_then(|(_, slot)| Self::kept(this, heap, slot))
            .map_or(JsLocal::NULL, JsLocal::as_value)
    }

    /// The setter of `on<name>`.
    pub fn set_event_handler<'a>(
        this: Target<'a>,
        heap: &JsHeap<'a>,
        name: EventName,
        value: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let target = this.payload_guard();
        let kind = name.to_js_string(heap);
        match (target.find_event_handler(kind), value.downcast()) {
            (None, None) => {}
            (None, Some(new)) => target.add(this, heap, kind, new, Flags::ATTRIBUTE, None, None)?,
            (Some((id, _)), None) => target.remove(this, heap, id),
            (Some((id, slot)), Some(new)) => {
                Self::keep_instead(this, heap, slot, new);
                target.listeners().with_group(kind.atom(), |group| {
                    group.listeners.get_mut(id)?.callback = NonZeroUsize::new(new.address())?;
                    Some(())
                });
            }
        }
        Ok(())
    }

    // ── dispatch ──

    /// What a listener throws is reported. A termination ends the dispatch.
    pub fn dispatch<'a>(
        this: Target<'a>,
        cx: &mut JsScope<'a>,
        event: JsWrapper<'a, Event>,
    ) -> core::result::Result<(), Stopped> {
        let dispatch = this.payload_guard().overrides.dispatch;
        dispatch.unwrap_or(Self::fire)(this, cx, event)
    }

    /// [`dispatch`](Self::dispatch), as this class does it.
    pub fn fire<'a>(
        this: Target<'a>,
        cx: &mut JsScope<'a>,
        event: JsWrapper<'a, Event>,
    ) -> core::result::Result<(), Stopped> {
        Self::fire_from(this, cx, event, &mut Progress::default())
    }

    /// For the listeners that `progress` has not got to.
    #[inline]
    pub(super) fn fire_from<'a>(
        this: Target<'a>,
        cx: &mut JsScope<'a>,
        event: JsWrapper<'a, Event>,
        progress: &mut Progress,
    ) -> core::result::Result<(), Stopped> {
        let target = this.payload_guard().as_seen_by_script(this, &cx.heap);
        Event::begin_dispatch(event, &cx.heap, target);
        if progress.is_propagation_stopped {
            event.payload_guard().stop_immediate_propagation();
        }
        let captures =
            (this.payload_guard().listeners.get()).is_some_and(|it| it.has_had_capture.get());
        let captured = if captures {
            Self::invoke(this, cx, event, Flags::CAPTURE, &mut progress.capture)
        } else {
            Ok(())
        };
        let result = captured
            .and_then(|()| Self::invoke(this, cx, event, Flags::empty(), &mut progress.bubble));
        progress.is_propagation_stopped = event.payload_guard().is_immediate_propagation_stopped();
        Event::end_dispatch(event);
        result
    }

    fn invoke<'a>(
        this: Target<'a>,
        cx: &mut JsScope<'a>,
        event: JsWrapper<'a, Event>,
        phase: Flags,
        cursor: &mut Option<Cursor>,
    ) -> core::result::Result<(), Stopped> {
        let target = this.payload_guard();
        let Some(listeners) = target.listeners.get() else {
            return Ok(());
        };
        let Some(context) = target.context() else {
            return Ok(());
        };
        let state = event.payload_guard();
        let kind = Event::kind(event, &cx.heap);
        let cursor = cursor.get_or_insert_with(|| Cursor::up_to(listeners.next_id.get()));
        let mut group = 0;
        while let Some((id, slot, flags, is_last)) = listeners.next(kind.atom(), &mut group, cursor)
        {
            if flags & Flags::CAPTURE != phase
                || (state.is_immediate_propagation_stopped()
                    && !flags.contains(Flags::RESISTS_STOP_PROPAGATION))
            {
                continue;
            }
            let Some(callback) = Self::callback(this, &cx.heap, slot, flags) else {
                continue;
            };
            if flags.contains(Flags::ONCE) {
                target.remove_from(this, &cx.heap, group, id);
            }
            let is_passive = flags.contains(Flags::PASSIVE);
            if is_passive {
                state.set_in_passive_listener(true);
            }
            let result = call_listener(cx, &context, callback, flags, event);
            if is_passive {
                state.set_in_passive_listener(false);
            }
            result?;
            // The cursor does not get to those that the listener has added.
            if is_last {
                break;
            }
        }
        Ok(())
    }

    // ── bindings ──

    pub(crate) fn constructor<'a>(
        heap: &JsHeap<'a>,
        structure: JsStructure<'a, Self>,
    ) -> Target<'a> {
        structure.create(
            heap,
            Self::new(WeakDomContext::current(heap), &Overrides::NONE),
        )
    }

    pub(crate) fn global_scope_for<'a>(heap: &JsHeap<'a>, this: JsLocal<'a>) -> Option<Target<'a>> {
        if this.is_undefined_or_null() && pretends_to_be_node() {
            return None;
        }
        Some(GlobalScope::target(heap.realm_of_global_receiver(this)?))
    }

    /// An event answers its target.
    pub(crate) fn global_scope_exposed_as<'a>(
        heap: &JsHeap<'a>,
        this: JsLocal<'a>,
    ) -> Option<Target<'a>> {
        if this.is_undefined_or_null() {
            heap.note_global_object_stood_in_for_receiver_of_events();
        }
        Self::global_scope_for(heap, this)
    }

    pub(crate) fn add_event_listener<'a>(
        &self,
        this: Target<'a>,
        cx: &mut JsScope<'a>,
        kind: EventType<'a>,
        listener: ListenerToAdd<'a>,
        options: OptionsToAdd<'a>,
    ) -> Result<'a, ()> {
        let ListenerToAdd::Object(callback) = listener else {
            let is_null = matches!(listener, ListenerToAdd::Null);
            let given = if is_null { "null" } else { "undefined" };
            let target = self.as_seen_by_script(this, &cx.heap);
            return Ok(warn_of_missing_listener(cx, target, kind, given)?);
        };
        self.add_with_options(this, &cx.heap, kind, callback, options)?;
        self.check_max_listeners(this, cx, kind)
    }

    #[inline]
    fn check_max_listeners<'a>(
        &self,
        this: Target<'a>,
        cx: &mut JsScope<'a>,
        kind: EventType<'a>,
    ) -> Result<'a, ()> {
        let Some(listeners) = self.listeners.get() else {
            return Ok(());
        };
        // Every listener has a slot.
        let at_most = f64::from(listeners.others_taken.get()) + 1.0;
        if (listeners.max.get()).is_some_and(|max| at_most <= max || max == 0.0) {
            return Ok(());
        }
        self.check_max_listeners_slow(this, cx, kind)
    }

    #[inline(never)]
    fn check_max_listeners_slow<'a>(
        &self,
        this: Target<'a>,
        cx: &mut JsScope<'a>,
        kind: EventType<'a>,
    ) -> Result<'a, ()> {
        let listeners = self.listeners();
        let max = self.max_listeners(&cx.heap);
        if max == 0.0 || listeners.has_warned_max_listeners.get() {
            return Ok(());
        }
        let count = self.count(kind);
        if count as f64 <= max {
            return Ok(());
        }
        listeners.has_warned_max_listeners.set(true);
        emit_max_listeners_warning(cx, this, kind, count, max)
    }

    pub(super) fn add_with_options<'a>(
        &self,
        this: Target<'a>,
        heap: &JsHeap<'a>,
        kind: EventType<'a>,
        callback: Callback<'a>,
        options: OptionsToAdd<'a>,
    ) -> Result<'a, ()> {
        let mut flags = Flags::empty();
        let (signal, weak_owner) = match options {
            OptionsToAdd::Capture(capture) => {
                flags.set(Flags::CAPTURE, capture);
                (None, None)
            }
            OptionsToAdd::Options(options) => {
                flags.set(Flags::CAPTURE, options.capture);
                flags.set(Flags::ONCE, options.once);
                flags.set(Flags::PASSIVE, options.passive);
                let resists = options.resist_stop_propagation;
                flags.set(Flags::RESISTS_STOP_PROPAGATION, resists);
                (options.signal, options.weak_owner.downcast())
            }
        };
        self.add(this, heap, kind, callback, flags, signal, weak_owner)
    }

    pub(crate) fn remove_event_listener<'a>(
        &self,
        this: Target<'a>,
        heap: &JsHeap<'a>,
        kind: EventType<'a>,
        callback: Option<Callback<'a>>,
        options: OptionsToRemove,
    ) {
        let Some(callback) = callback else { return };
        self.remove_collected(this, heap);
        let mut flags = Flags::empty();
        flags.set(
            Flags::CAPTURE,
            match options {
                OptionsToRemove::Capture(capture) => capture,
                OptionsToRemove::Options(options) => options.capture,
            },
        );
        let found = self.listeners.get().and_then(|it| {
            let group = it.position(kind.atom())?;
            Some((group, it.groups.borrow()[group].find(callback, flags)?))
        });
        if let Some((group, id)) = found {
            self.remove_from(this, heap, group, id);
        }
    }

    pub(crate) fn dispatch_event<'a>(
        &self,
        this: Target<'a>,
        cx: &mut JsScope<'a>,
        event: JsWrapper<'a, Event>,
    ) -> Result<'a, bool> {
        let state = event.payload_guard();
        if state.is_being_dispatched() {
            return Err(already_being_dispatched(cx, event)?);
        }
        if self.context().is_none() {
            return Ok(false);
        }
        state.set_untrusted();
        Self::dispatch(this, cx, event)?;
        Ok(state.get_return_value())
    }

    pub(crate) fn has_listeners_for<'a>(
        &self,
        cx: &mut JsScope<'a>,
        kind: JsLocal<'a>,
    ) -> JsResult<JsLocal<'a>> {
        Ok(JsLocal::boolean(self.count(kind.to_atom_string(cx)?) > 0))
    }

    pub(crate) fn fire_message_event<'a>(
        &self,
        this: Target<'a>,
        cx: &mut JsScope<'a>,
        kind: JsLocal<'a>,
        data: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let kind = kind.to_atom_string(cx)?;
        let event = MessageEvent::create_of_type(&cx.heap, kind, data);
        Ok(Self::dispatch(this, cx, event.base())?)
    }

    pub(crate) fn listeners_for_inspector<'a>(
        heap: &JsHeap<'a>,
        value: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let this = match heap.realm_of_global_object(value) {
            Some(realm) => GlobalScope::target(realm),
            None => match value.as_wrapper::<Self>() {
                Some(this) => this,
                None => return Ok(JsLocal::UNDEFINED),
            },
        };
        let target = this.payload_guard();
        target.remove_collected(this, heap);
        let listeners = target.listeners.get();
        let groups = listeners.filter(|_| target.context().is_some()).map(|it| {
            let copy = |group: &Group| {
                let listeners = group.listeners.iter().map(|(_, it)| (it.slot, it.flags));
                let kind = bun_core::String::from_wtf(group.kind.clone());
                (kind, listeners.collect::<Vec<_>>())
            };
            it.groups.borrow().iter().map(copy).collect::<Vec<_>>()
        });
        let Some(groups) = groups.filter(|it| !it.is_empty()) else {
            return Ok(JsLocal::NULL);
        };
        let by_type = heap.create_object(groups.iter().map(|(kind, listeners)| {
            let described = listeners.iter().filter_map(|&(slot, flags)| {
                Some(ListenerForInspector {
                    callback: Self::callback(this, heap, slot, flags)?,
                    capture: flags.contains(Flags::CAPTURE),
                    passive: flags.contains(Flags::PASSIVE),
                    once: flags.contains(Flags::ONCE),
                })
            });
            let described = heap.create_array(described, |heap, it| it.into_js(heap))?;
            Ok((PropertyKey::Name(kind), described.as_value()))
        }))?;
        Ok(by_type.as_value())
    }
}

/// https://dom.spec.whatwg.org/#concept-event-listener-inner-invoke
#[inline(always)]
fn call_listener<'a>(
    cx: &mut JsScope<'a>,
    context: &WeakDomContext,
    listener: Callback<'a>,
    flags: Flags,
    event: JsWrapper<'a, Event>,
) -> core::result::Result<(), Stopped> {
    if context.is_js_execution_forbidden() {
        return Ok(());
    }
    let Some(cx) = cx.in_realm_of(listener) else {
        return Ok(());
    };
    let (function, this) = match listener.as_value().as_callable() {
        Some(function) => (function, Event::current_target(event, &cx.heap)),
        None if flags.contains(Flags::ATTRIBUTE) => return Ok(()),
        None => match listener.get(cx, BuiltinName::handleEvent) {
            Err(error) => return report_listener_exception(cx, error.into()),
            Ok(method) => {
                let Some(method) = method.as_callable() else {
                    let error = cx.heap.type_error(format_args!(
                        "'handleEvent' property of event listener should be callable"
                    ));
                    return report_listener_exception(cx, error);
                };
                (method, listener.as_value())
            }
        },
    };
    context.enter(cx, |cx| {
        let argument = if flags.contains(Flags::NODE_STYLE) {
            Event::node_value(event, &cx.heap)
        } else {
            event.as_value().as_value()
        };
        let result = match function.call_directly(cx, this, argument) {
            Ok(result) => result,
            Err(error) => return report_listener_exception(cx, error.into()),
        };
        if let Some(object) = result.downcast::<JSObject>() {
            return report_if_it_rejects(cx, object)
                .or_else(|error| report_listener_exception(cx, error));
        }
        if flags.contains(Flags::ATTRIBUTE) && result.is_false() {
            event.payload_guard().prevent_default();
        }
        Ok(())
    })
}

/// `emitUncaughtException` of Node's lib/internal/event_target.js: the dispatch and its caller finish first.
#[cold]
fn report_listener_exception<'a>(
    cx: &mut JsScope<'a>,
    error: Error<'a>,
) -> core::result::Result<(), Stopped> {
    // The test runner wants to know which test, or which `expect(fn).toThrow()`, it came from.
    if isBunTest.load(Ordering::Relaxed) {
        return cx.report(error);
    }
    let error = error.into_js_error(cx.global());
    if error == JsError::Terminated || cx.heap.has_pending_termination() {
        return cx.report(error.into());
    }
    let thrown = cx.global().take_error(error);
    report_rejection_on_next_tick(cx, JsLocal::new(&cx.heap, thrown))
        .or_else(|error| cx.catch(error))
}

/// `addCatch` of Node's lib/internal/event_target.js.
#[inline(never)]
fn report_if_it_rejects<'a>(cx: &mut JsScope<'a>, result: JsLocal<'a, JSObject>) -> Result<'a, ()> {
    let Some(then) = result.get(cx, BuiltinName::then)?.as_callable() else {
        return Ok(());
    };
    let on_rejected = JSFunction::create(
        cx.global(),
        "",
        Bun__EventTarget__reportRejectionOnNextTick,
        1,
        CreateJSFunctionOptions::default(),
    );
    let on_rejected = JsLocal::new(&cx.heap, on_rejected);
    then.call(cx, result, &[JsLocal::UNDEFINED, on_rejected])?;
    Ok(())
}

pub(crate) fn report_rejection_on_next_tick<'a>(
    cx: &mut JsScope<'a>,
    reason: JsLocal<'a>,
) -> JsResult<()> {
    let global = cx.default_realm().global();
    let options = CreateJSFunctionOptions {
        implementation_visibility: ImplementationVisibility::Private,
        ..Default::default()
    };
    let report = JSFunction::create(global, "", Bun__EventTarget__reportRejection, 1, options);
    match JSValue::call_next_tick_1(report, global, reason.to_js()) {
        // Queueing a tick runs script, for which there may be no stack left. Queueing a microtask does not.
        Err(JsError::Thrown) if global.clear_exception_except_termination() => {
            global.queue_microtask(report, &[reason.to_js()]);
            Ok(())
        }
        queued => queued,
    }
}

pub(crate) fn report_rejection<'a>(
    cx: &mut JsScope<'a>,
    reason: JsLocal<'a>,
) -> core::result::Result<(), Stopped> {
    // Not in an `Exception`, which is printed without the error's properties if it has no frames.
    report_unhandled_error(cx.global(), reason.to_js());
    cx.take_termination()
}

#[cold]
fn warn_of_missing_listener<'a>(
    cx: &mut JsScope<'a>,
    target: JsLocal<'a, JSObject>,
    kind: EventType<'a>,
    given: &str,
) -> JsResult<()> {
    let warning = cx.global().create_error_instance(format_args!(
        "addEventListener called with {given} which has no effect."
    ));
    let name = b"AddEventListenerArgumentTypeWarning";
    describe_warning(&cx.heap, warning, name, target, kind);
    let absent = JSValue::UNDEFINED;
    cx.global().emit_warning(warning, absent, absent, absent)
}

#[cold]
fn emit_max_listeners_warning<'a>(
    cx: &mut JsScope<'a>,
    target: Target<'a>,
    kind: EventType<'a>,
    count: usize,
    max: f64,
) -> Result<'a, ()> {
    let has_brackets = target.payload_guard().overrides.has_bracketed_name;
    let (open, close) = if has_brackets { ("[", "]") } else { ("", "") };
    let name = target.class_name(&cx.heap)?;
    let global = cx.global();
    let mut message = StringBuilder::init();
    let text = format_args!("Possible EventTarget memory leak detected. {count} ");
    message.append_latin1(std::fmt::format(text).as_bytes());
    message.append_string(&bun_core::String::from_wtf(kind.to_atom()));
    message.append_latin1(b" listeners added to ");
    message.append_latin1(open.as_bytes());
    message.append_string(&name);
    let text = format_args!(
        "{close}. MaxListeners is {max}. Use events.setMaxListeners() to increase limit"
    );
    message.append_latin1(std::fmt::format(text).as_bytes());
    let message = message.to_string(global)?.to_bun_string(global)?;
    let warning = error_instance(&message, global, ErrorKind::Error);
    describe_warning(
        &cx.heap,
        warning,
        b"MaxListenersExceededWarning",
        target.as_value(),
        kind,
    );
    warning.put(cx.global(), b"count", JSValue::js_number(count as f64));
    let absent = JSValue::UNDEFINED;
    Ok(cx.global().emit_warning(warning, absent, absent, absent)?)
}

fn describe_warning<'a>(
    heap: &JsHeap<'a>,
    warning: JSValue,
    name: &[u8],
    target: JsLocal<'a, JSObject>,
    kind: EventType<'a>,
) {
    if let Some(warning) = JsLocal::new(heap, warning).downcast::<JSObject>() {
        let name = heap.create_latin1_string(name);
        warning.define(heap, BuiltinName::name, name, Enumerable::Yes);
        warning.define(heap, BuiltinName::target, target, Enumerable::Yes);
        warning.define(heap, BuiltinName::type_, kind, Enumerable::Yes);
    }
}

#[cold]
fn already_being_dispatched<'a>(
    cx: &mut JsScope<'a>,
    event: JsWrapper<'a, Event>,
) -> JsResult<Error<'a>> {
    let kind = Event::kind(event, &cx.heap).to_js();
    let global = cx.global();
    let mut message = StringBuilder::init();
    message.append_latin1(b"The event \"");
    message.append_string(&kind.to_bun_string(global)?);
    message.append_latin1(b"\" is already being dispatched");
    let message = message.to_string(global)?.to_bun_string(global)?;
    let error = ErrorCode::EVENT_RECURSION.with_message(global, &message);
    Ok(Error::from_value(JsLocal::new(&cx.heap, error)))
}

/// `getEventListeners` of `node:events`.
pub(crate) fn get_event_listeners<'a>(
    cx: &mut JsScope<'a>,
    target: JsLocal<'a>,
    kind: EventType<'a>,
) -> Result<'a, JsLocal<'a, JSArray>> {
    let Some(this) = target.as_wrapper::<EventTarget>() else {
        let expected = "an instance of EventEmitter or EventTarget";
        let error =
            (cx.global()).throw_invalid_argument_type_value2("emitter", expected, target.to_js());
        return Err(error.into());
    };
    let (heap, target) = (&cx.heap, this.payload_guard());
    let slots = target.listeners.get().and_then(|it| {
        it.with_group(kind.atom(), |group| {
            let slots = group.listeners.iter().map(|(_, it)| (it.slot, it.flags));
            Some(slots.collect::<SmallVec<[_; 8]>>())
        })
    });
    let callbacks = (slots.into_iter().flatten())
        .filter_map(|(slot, flags)| EventTarget::callback(this, heap, slot, flags));
    heap.create_array(callbacks, to_js::any)
}

/// `listenerCount` of `node:events`.
pub(crate) fn count_event_listeners<'a>(
    cx: &mut JsScope<'a>,
    target: JsLocal<'a>,
    kind: JsLocal<'a>,
) -> JsResult<Option<u32>> {
    let global_scope_target = || {
        let object = target.downcast::<JSObject>()?;
        EventTarget::global_scope_for(&cx.heap, object.as_value())
    };
    let Some(this) = target.as_wrapper().or_else(global_scope_target) else {
        return Ok(None);
    };
    let kind = kind.to_atom_string(cx)?;
    let target = this.payload_guard();
    target.remove_collected(this, &cx.heap);
    Ok(Some(target.count(kind) as u32))
}

pub(crate) fn get_max_listeners<'a>(heap: &JsHeap<'a>, target: JsLocal<'a>) -> Option<f64> {
    let this = target.as_wrapper::<EventTarget>()?;
    Some(this.payload_guard().max_listeners(heap))
}

pub(crate) fn is_web_message_port<'a>(heap: &JsHeap<'a>, target: JsLocal<'a>) -> bool {
    !pretends_to_be_node()
        && target.as_wrapper::<MessagePortRef>().is_some()
        && !GlobalScope::has_loaded_worker_threads(heap)
}

pub(crate) fn set_max_listeners<'a>(heap: &JsHeap<'a>, target: JsLocal<'a>, count: f64) {
    if let Some(this) = target.as_wrapper::<EventTarget>() {
        let target = this.payload_guard();
        target.listeners().max.set(Some(count));
        target.listeners().has_warned_max_listeners.set(false);
    } else if target.is_undefined() {
        GlobalScope::set_default_max_listeners(heap, count);
    }
}

pub(crate) fn call_abort_listener<'a>(
    cx: &mut JsScope<'a>,
    signal: JsLocal<'a>,
    listener: JsLocal<'a, Callable>,
) -> Result<'a, ()> {
    let event = Event::create(&cx.heap, EventName::Abort);
    if let Some(target) = signal.as_wrapper::<EventTarget>() {
        Event::begin_dispatch(event, &cx.heap, target.as_value());
    }
    let result = listener.call(cx, JsLocal::UNDEFINED, &[event.as_value().as_value()]);
    Event::end_dispatch(event);
    result.map(drop)
}

pub(crate) fn abort_with_reason<'a>(
    cx: &mut JsScope<'a>,
    signal: JsLocal<'a>,
    reason: JsLocal<'a>,
) -> core::result::Result<(), Stopped> {
    match signal.as_wrapper::<AbortSignalRef>() {
        Some(signal) => Ok(signal.payload_guard().abort_with(cx, reason)?),
        None => Ok(()),
    }
}

// ── `NodeEventTarget` of Node's lib/internal/event_target.js ──

pub(crate) fn event_names<'a>(
    heap: &JsHeap<'a>,
    target: JsLocal<'a>,
) -> Result<'a, JsLocal<'a, JSArray>> {
    let mut names = Vec::new();
    if let Some(this) = target.as_wrapper::<EventTarget>() {
        let target = this.payload_guard();
        target.remove_collected(this, heap);
        if let Some(listeners) = target.listeners.get() {
            let groups = listeners.groups.borrow();
            names.extend(
                groups
                    .iter()
                    .map(|it| bun_core::String::from_wtf(it.kind.clone())),
            );
        }
    }
    heap.create_array(names, to_js::string)
}

/// `None` for a symbol, which Node takes here though no listener can have it as its type.
fn type_to_look_up<'a>(cx: &mut JsScope<'a>, kind: JsLocal<'a>) -> JsResult<Option<EventType<'a>>> {
    if kind.to_js().is_symbol() {
        return Ok(None);
    }
    kind.to_atom_string(cx).map(Some)
}

#[inline]
fn node_event_target<'a>(cx: &mut JsScope<'a>, receiver: JsLocal<'a>) -> Result<'a, Target<'a>> {
    match receiver.as_wrapper() {
        Some(this) if js_NodeEventTarget::from_js(&receiver.to_js()).is_some() => Ok(this),
        _ => target_behind(cx, receiver)?.ok_or_else(|| {
            let message = format_args!("Value of \"this\" must be of type NodeEventTarget");
            (cx.heap).error_with_code(ErrorCode::ERR_INVALID_THIS, message)
        }),
    }
}

/// Node keeps the listeners in a property, so an object that inherits from a target works too.
/// A proxy is never unwrapped: a listener would get its target as `this`.
#[cold]
fn target_behind<'a>(cx: &mut JsScope<'a>, receiver: JsLocal<'a>) -> JsResult<Option<Target<'a>>> {
    // With a proxy in it, the chain can be a cycle.
    const MAX_DEPTH: usize = 16;
    let mut link = receiver.to_js();
    for _ in 0..MAX_DEPTH {
        if !link.is_object() {
            break;
        }
        if let Some(target) = JsLocal::new(&cx.heap, link).as_wrapper::<EventTarget>() {
            let class = js_NodeEventTarget::constructor(&cx.heap).to_js();
            return Ok(link.is_instance_of(cx.global(), class)?.then_some(target));
        }
        link = link.get_prototype(cx.global())?;
    }
    Ok(None)
}

impl EventTarget {
    pub(crate) fn set_max_listeners<'a>(
        receiver: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        count: JsLocal<'a>,
    ) -> Result<'a, ()> {
        const NAME: &[u8] = b"setMaxListeners";
        let this = node_event_target(cx, receiver)?;
        let (global, count) = (cx.global(), count.to_js());
        let count = match count.get_number() {
            Some(count) if count >= 0.0 => Ok(count),
            Some(count) => {
                let options = bun_core::fmt::OutOfRangeOptions {
                    field_name: NAME,
                    min: 0,
                    ..Default::default()
                };
                Err(global.throw_range_error(count, options))
            }
            None if count.is_undefined() => Ok(GlobalScope::default_max_listeners(&cx.heap)),
            None => Err(global.throw_invalid_argument_type_value(NAME, "number", count)),
        }?;
        set_max_listeners(&cx.heap, this.as_value().as_value(), count);
        Ok(())
    }

    pub(crate) fn get_max_listeners<'a>(
        receiver: JsLocal<'a>,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, f64> {
        let this = node_event_target(cx, receiver)?;
        Ok(this.payload_guard().max_listeners(&cx.heap))
    }

    pub(crate) fn event_names<'a>(
        receiver: JsLocal<'a>,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        let this = node_event_target(cx, receiver)?;
        event_names(&cx.heap, this.as_value().as_value())
    }

    pub(crate) fn listener_count<'a>(
        receiver: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        kind: JsLocal<'a>,
    ) -> Result<'a, u32> {
        let this = node_event_target(cx, receiver)?;
        let kind = type_to_look_up(cx, kind)?;
        let target = this.payload_guard();
        target.remove_collected(this, &cx.heap);
        Ok(kind.map_or(0, |kind| target.count(kind) as u32))
    }

    pub(crate) fn off<'a>(
        receiver: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        kind: EventType<'a>,
        callback: Option<Callback<'a>>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let this = node_event_target(cx, receiver)?;
        let remove = this.as_value().get(cx, BuiltinName::removeEventListener)?;
        if !remove.to_js().is_non_bound_host_function()
            && let Some(replacement) = remove.as_callable()
        {
            let callback = callback.map_or(JsLocal::UNDEFINED, |it| it.as_value());
            let arguments = [kind.as_value(), callback, options];
            replacement.call(cx, this.as_value().as_value(), &arguments)?;
            return Ok(receiver);
        }
        let capture = match options.downcast::<JSObject>() {
            Some(options) => options.get_named(cx, "capture")?,
            None => options,
        };
        let options = OptionsToRemove::Capture(capture.to_js().to_boolean());
        (this.payload_guard()).remove_event_listener(this, &cx.heap, kind, callback, options);
        Ok(receiver)
    }

    pub(crate) fn on<'a>(
        receiver: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        kind: EventType<'a>,
        listener: ListenerToAdd<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        Self::add_node_style(receiver, cx, kind, listener, Flags::empty())?;
        Ok(receiver)
    }

    pub(crate) fn once<'a>(
        receiver: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        kind: EventType<'a>,
        listener: ListenerToAdd<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        Self::add_node_style(receiver, cx, kind, listener, Flags::ONCE)?;
        Ok(receiver)
    }

    fn add_node_style<'a>(
        receiver: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        kind: EventType<'a>,
        listener: ListenerToAdd<'a>,
        flags: Flags,
    ) -> Result<'a, ()> {
        let this = node_event_target(cx, receiver)?;
        let target = this.payload_guard();
        let ListenerToAdd::Object(callback) = listener else {
            let options = OptionsToAdd::Capture(false);
            return target.add_event_listener(this, cx, kind, listener, options);
        };
        let flags = flags | Flags::NODE_STYLE;
        target.add(this, &cx.heap, kind, callback, flags, None, None)?;
        target.check_max_listeners(this, cx, kind)
    }

    pub(crate) fn emit<'a>(
        receiver: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        kind: JsLocal<'a>,
        value: JsLocal<'a>,
    ) -> Result<'a, bool> {
        let this = node_event_target(cx, receiver)?;
        if !kind.to_js().is_string_literal() {
            let error =
                (cx.global()).throw_invalid_argument_type_value("type", "string", kind.to_js());
            return Err(error.into());
        }
        let kind = kind.to_atom_string(cx)?;
        let (heap, target) = (&cx.heap, this.payload_guard());
        target.remove_collected(this, heap);
        if target.count(kind) == 0 {
            return Ok(false);
        }
        let is = |name: EventName| kind.atom() == name.to_js_string(heap).atom();
        let is_message = is(EventName::Message) || is(EventName::MessageError);
        let event = if is_message && this.downcast::<MessagePortRef>().is_some() {
            MessageEvent::create_of_type(heap, kind, or_null(value)).base()
        } else {
            CustomEvent::create(heap, kind, value).base()
        };
        let state = event.payload_guard();
        state.set_untrusted();
        state.set_emitted(Some(value));
        let result = Self::dispatch(this, cx, event);
        state.set_emitted(None);
        result?;
        Ok(true)
    }

    pub(crate) fn remove_listeners<'a>(
        receiver: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        kind: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let this = node_event_target(cx, receiver)?;
        if kind.is_undefined() {
            Self::remove_all_listeners(this, &cx.heap);
        } else if let Some(kind) = type_to_look_up(cx, kind)? {
            let target = this.payload_guard();
            target.remove_if(this, &cx.heap, &|group, _| group.is_for(kind.atom()));
        }
        Ok(receiver)
    }
}
