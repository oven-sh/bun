//! https://dom.spec.whatwg.org/#interface-eventtarget

use core::cell::{Cell, OnceCell, RefCell};
use core::num::NonZeroUsize;

use bun_collections::smallvec::SmallVec;
use bun_core::WTFString;
use bun_ptr::CellExt as _;

use super::abort_signal::{AbortSignalRef, ListenerRemoval};
use super::event::{Event, EventType};
use super::global_scope::GlobalScope;
use super::message_event::MessageEvent;
use super::ordered::{Cursor, Ordered};
use crate::bindgen::{
    Error, JsHeap, JsHidden, JsLocal, JsScope, JsStructure, JsWrapper, PropertyKey, Result, Slots,
    to_js,
};
use crate::generated_bindgen::event::EventName;
use crate::generated_bindgen::event_target::{
    Bun__EventTarget__reportRejection, Bun__EventTarget__reportRejectionOnNextTick,
    ListenerForInspector, ListenerToAdd, OptionsToAdd, OptionsToRemove, js_EventTarget as js,
};
use crate::js_function::{CreateJSFunctionOptions, ImplementationVisibility};
use crate::js_object::Enumerable;
use crate::{
    BuiltinName, ErrorCode, JSArray, JSFunction, JSObject, JSValue, JsResult, Stopped,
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
        /// With threads, if it has a `removal`. Not a listener of a signal, whose own abort may be the earlier one.
        const ASKS_SIGNAL = 1 << 5;
    }
}

struct Listener {
    /// The address of what is in `slot`.
    callback: NonZeroUsize,
    slot: Slot,
    flags: Flags,
    removal: Option<ListenerRemoval>,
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
    has_had_capture: Cell<bool>,
    /// Script sees what is in the first slot, a target of another thread, in its place.
    is_stand_in: Cell<bool>,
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

    /// `group` is where the group for `atom` has been, and then where it is.
    fn next(
        &self,
        atom: usize,
        group: &mut usize,
        cursor: &mut Cursor,
    ) -> Option<(u64, Slot, Flags)> {
        let groups = self.groups.borrow();
        if !groups.get(*group).is_some_and(|it| it.is_for(atom)) {
            *group = self.position(atom)?;
        }
        let (id, listener) = groups[*group].listeners.next(cursor)?;
        Some((id, listener.slot, listener.flags))
    }

    /// Another thread has aborted the signal that removes it.
    #[cold]
    #[inline(never)]
    fn is_as_good_as_removed(&self, group: usize, id: u64) -> bool {
        (self.groups.borrow_mut()[group].listeners.get_mut(id)).is_some_and(|it| {
            it.flags.contains(Flags::ASKS_SIGNAL)
                && it.removal.as_ref().is_some_and(ListenerRemoval::is_due)
        })
    }

    /// If it is as good as removed, `Group::find` no longer finds it.
    #[cold]
    #[inline(never)]
    fn lets_add_again(&self, group: usize, id: u64) -> bool {
        let is_removed = self.is_as_good_as_removed(group, id);
        if is_removed && let Some(it) = self.groups.borrow_mut()[group].listeners.get_mut(id) {
            it.callback = NonZeroUsize::MAX;
        }
        is_removed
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
            this.realm(heap).global_object_value()
        } else if self.listeners.get().is_some_and(|it| it.is_stand_in.get()) {
            Self::kept(this, heap, Slot(0)).expect("it is never released")
        } else {
            this.as_value()
        }
    }

    /// `this` is new.
    pub(super) fn stand_in_for<'a>(this: Target<'a>, heap: &JsHeap<'a>, original: Target<'a>) {
        let target = this.payload_guard();
        target.listeners().first_is_taken.set(true);
        target.listeners().is_stand_in.set(true);
        js::set_first_kept(this, heap, original.as_value().as_value());
    }

    /// The target of another thread that this one stands in for.
    pub(super) fn original_of<'a>(this: Target<'a>, heap: &JsHeap<'a>) -> Option<JsLocal<'a>> {
        let target = this.payload_guard();
        let is_stand_in = target.listeners.get()?.is_stand_in.get();
        js::first_kept(this, heap).filter(|_| is_stand_in)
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
        mut flags: Flags,
        signal: Option<JsWrapper<'a, AbortSignalRef>>,
    ) -> Result<'a, ()> {
        if let Some(signal) = signal {
            if signal.payload_guard().is_aborted_for_consumer(signal, heap) {
                return Ok(());
            }
            if crate::js_threads::enabled()
                && this
                    .as_value()
                    .as_value()
                    .as_signal_of_any_thread()
                    .is_none()
            {
                flags |= Flags::ASKS_SIGNAL;
            }
        }
        let signal = signal.map(JsWrapper::payload_guard);
        let listeners = self.listeners();
        let identity = flags & (Flags::CAPTURE | Flags::ATTRIBUTE);
        let group = listeners.position(kind.atom());
        let same = group.and_then(|it| listeners.groups.borrow()[it].find(callback, identity));
        if let (Some(group), Some(id)) = (group, same)
            && !(crate::js_threads::enabled() && listeners.lets_add_again(group, id))
        {
            return Ok(());
        }
        let Some(address) = NonZeroUsize::new(callback.address()) else {
            return Ok(());
        };
        let slot = Self::keep(this, heap, callback)?;
        let id = listeners.next_id.replace(listeners.next_id.get() + 1);
        let listener = Listener {
            callback: address,
            slot,
            flags,
            removal: signal.map(|it| it.remove_listener_when_aborted(heap, this, id)),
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
            (None, Some(new)) => target.add(this, heap, kind, new, Flags::ATTRIBUTE, None)?,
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
        let result = Self::invoke(this, cx, event, Flags::CAPTURE, &mut progress.capture)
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
        if phase == Flags::CAPTURE && !listeners.has_had_capture.get() {
            return Ok(());
        }
        let Some(context) = target.context() else {
            return Ok(());
        };
        let state = event.payload_guard();
        let kind = Event::kind(event, &cx.heap);
        let cursor = cursor.get_or_insert_with(|| Cursor::up_to(listeners.next_id.get()));
        let mut group = 0;
        while let Some((id, slot, flags)) = listeners.next(kind.atom(), &mut group, cursor) {
            if (flags & (Flags::CAPTURE | Flags::ASKS_SIGNAL) != phase
                && (flags & Flags::CAPTURE != phase || listeners.is_as_good_as_removed(group, id)))
                || (state.is_immediate_propagation_stopped()
                    && !flags.contains(Flags::RESISTS_STOP_PROPAGATION))
            {
                continue;
            }
            let Some(callback) = Self::kept(this, &cx.heap, slot) else {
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
        GlobalScope::target(heap.realm_of_global_receiver(this)?)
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
        self.add_with_options(this, &cx.heap, kind, callback, options)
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
        let signal = match options {
            OptionsToAdd::Capture(capture) => {
                flags.set(Flags::CAPTURE, capture);
                None
            }
            OptionsToAdd::Options(options) => {
                flags.set(Flags::CAPTURE, options.capture);
                flags.set(Flags::ONCE, options.once);
                flags.set(Flags::PASSIVE, options.passive);
                let resists = options.resist_stop_propagation;
                flags.set(Flags::RESISTS_STOP_PROPAGATION, resists);
                options.signal
            }
        };
        self.add(this, heap, kind, callback, flags, signal)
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
        Ok(!state.get_default_prevented())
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
            None => value.as_wrapper::<Self>(),
        };
        let Some(this) = this else {
            return Ok(JsLocal::UNDEFINED);
        };
        let target = this.payload_guard();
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
                    callback: Self::kept(this, heap, slot)?,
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
            Err(error) => return cx.report(error.into()),
            Ok(method) => {
                let Some(method) = method.as_callable() else {
                    let error = cx.heap.type_error(format_args!(
                        "'handleEvent' property of event listener should be callable"
                    ));
                    return cx.report(error);
                };
                (method, listener.as_value())
            }
        },
    };
    context.enter(cx, |cx| {
        let arguments = [event.as_value().as_value()];
        let Some(result) = function.call_or_report(cx, this, &arguments)? else {
            return Ok(());
        };
        if let Some(object) = result.downcast::<JSObject>() {
            return report_if_it_rejects(cx, object).or_else(|error| cx.report(error));
        }
        if flags.contains(Flags::ATTRIBUTE) && result.is_false() {
            event.payload_guard().prevent_default();
        }
        Ok(())
    })
}

/// `addCatch` of Node's lib/internal/event_target.js.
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
    JSValue::call_next_tick_1(report, global, reason.to_js())
}

pub(crate) fn report_rejection<'a>(
    cx: &mut JsScope<'a>,
    reason: JsLocal<'a>,
) -> core::result::Result<(), Stopped> {
    cx.report(Error::from_value(reason))
}

#[cold]
fn warn_of_missing_listener<'a>(
    cx: &mut JsScope<'a>,
    target: JsLocal<'a, JSObject>,
    kind: EventType<'a>,
    given: &str,
) -> JsResult<()> {
    let warning = cx.global().create_error_instance(format_args!(
        "addEventListener called with {given} listener, which has no effect."
    ));
    let heap = &cx.heap;
    if let Some(warning) = JsLocal::new(heap, warning).downcast::<JSObject>() {
        let name = heap.create_latin1_string(b"AddEventListenerArgumentTypeWarning");
        warning.define(heap, BuiltinName::name, name, Enumerable::Yes);
        warning.define(heap, BuiltinName::target, target, Enumerable::Yes);
        warning.define(heap, BuiltinName::type_, kind, Enumerable::Yes);
    }
    let absent = JSValue::UNDEFINED;
    cx.global().emit_warning(warning, absent, absent, absent)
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
    let heap = &cx.heap;
    let target = JsLocal::new(&cx.heap, crate::js_threads::as_receiver(target.to_js()));
    let Some(this) = target.as_wrapper::<EventTarget>() else {
        return Err(heap.error_with_code(
            ErrorCode::INVALID_ARG_TYPE,
            format_args!("ERR_INVALID_ARG_TYPE: first argument must be of type EventEmitter"),
        ));
    };
    let target = this.payload_guard();
    let slots = target.listeners.get().and_then(|it| {
        it.with_group(kind.atom(), |group| {
            let slots = group.listeners.iter().map(|(_, it)| it.slot);
            Some(slots.collect::<SmallVec<[Slot; 8]>>())
        })
    });
    let callbacks =
        (slots.into_iter().flatten()).filter_map(|it| EventTarget::kept(this, heap, it));
    heap.create_array(callbacks, to_js::any)
}

/// `listenerCount` of `node:events`.
pub(crate) fn count_event_listeners<'a>(
    cx: &mut JsScope<'a>,
    target: JsLocal<'a>,
    kind: JsLocal<'a>,
) -> JsResult<Option<u32>> {
    let target = JsLocal::new(&cx.heap, crate::js_threads::as_receiver(target.to_js()));
    let Some(this) = target.as_wrapper::<EventTarget>() else {
        return Ok(None);
    };
    let kind = kind.to_atom_string(cx)?;
    Ok(Some(this.payload_guard().count(kind) as u32))
}
