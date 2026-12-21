//! https://w3c.github.io/hr-time/#the-performance-attribute, https://w3c.github.io/user-timing/

use core::cell::{Cell, RefCell};
use std::collections::VecDeque;
use std::rc::Rc;

use bun_collections::hashbrown::HashTable;
use bun_collections::smallvec::{SmallVec, smallvec};
use bun_event_loop::{BoxedTask, ContextId, Task, TaskTag, task_tag};
use bun_removable_features::{call_removable, removable_definition};
use bun_sort::SortByNumber as _;

use super::event::Event;
use super::event_target::{EventTarget, Slot};
use super::ordered::Ordered;
use super::performance_entry::{self as entry, Name, PerformanceEntry};
use super::performance_observer::{self as observer, PerformanceObserver};
use super::performance_resource_timing::{FetchTimes, MarkResourceTimingArgs};
use super::transfer_list::type_error;
use crate::bindgen::{
    Error, JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result, StrongWrapper, to_js,
};
use crate::bun_string_jsc::{ErrorKind, error_instance};
use crate::generated_bindgen::event::EventName;
use crate::generated_bindgen::performance::{
    MarkOrTime, PerformanceEntryType as EntryType, PerformanceJSON, PerformanceMarkOptions,
    PerformanceMeasureOptions, PerformanceTimingJSON, StartOrMeasureOptions, js_Performance as js,
};
use crate::node_timing::Milestone;
use crate::virtual_machine::VirtualMachine;
use crate::virtual_machine_exports::{read_origin_timer, read_origin_timer_start};
use crate::{ErrorCode, JSArray, JSGlobalObject, JsResult, MarkedList, Stopped, StringBuilder};

struct Recorded {
    /// In [`Buffer::in_order`].
    id: u64,
    entry: Rc<PerformanceEntry>,
}

/// The entries of a name. Not empty.
type Namesakes = SmallVec<[Recorded; 1]>;

type Entries<'b> = Vec<&'b Rc<PerformanceEntry>>;

#[derive(Default)]
struct Buffer {
    in_order: Ordered<Rc<PerformanceEntry>, 0>,
    by_name: HashTable<Namesakes>,
    next_id: u64,
}

fn hash(atom: usize) -> u64 {
    bun_wyhash::auto_hash(&atom)
}

fn is_for(atom: usize) -> impl Fn(&Namesakes) -> bool {
    move |it| it[0].entry.atom() == atom
}

fn rehash(namesakes: &Namesakes) -> u64 {
    hash(namesakes[0].entry.atom())
}

impl Buffer {
    const FEW: usize = 64;

    fn add(&mut self, entry: Rc<PerformanceEntry>) {
        let (atom, id) = (entry.atom(), self.next_id);
        self.in_order.push(id, Rc::clone(&entry));
        let recorded = Recorded { id, entry };
        match self.by_name.find_mut(hash(atom), is_for(atom)) {
            Some(namesakes) => namesakes.push(recorded),
            None => drop((self.by_name).insert_unique(hash(atom), smallvec![recorded], rehash)),
        }
        self.next_id += 1;
    }

    fn named(&self, name: Name<'_>) -> &[Recorded] {
        let atom = name.atom();
        (self.by_name.find(hash(atom), is_for(atom))).map_or(&[], |it| it)
    }

    fn clear(this: &RefCell<Self>, name: Option<Name<'_>>) {
        match name {
            Some(name) => this.borrow_mut().remove(name.atom()),
            // Not during a borrow: to release a name can run the finalizer of an addon.
            None => drop(this.take()),
        }
    }

    fn remove(&mut self, atom: usize) {
        if let Ok(found) = self.by_name.find_entry(hash(atom), is_for(atom)) {
            for it in found.remove().0.iter().rev() {
                self.in_order.remove(it.id);
            }
        }
        let names = self.by_name.len().max(Self::FEW);
        if self.by_name.capacity() > 8 * names {
            self.by_name.shrink_to(2 * names, rehash);
        }
    }

    /// In chronological order, and in that of their creation where that does not decide.
    fn entries(&self, name: Option<Name<'_>>) -> Entries<'_> {
        let mut entries = Vec::new();
        if let Some(name) = name {
            entries.extend(self.named(name).iter().map(|it| &it.entry));
        } else {
            entries.reserve(self.in_order.len());
            entries.extend(self.in_order.iter().map(|(_, it)| it));
        }
        entries.sort_by_number(|it| it.chronological());
        entries
    }

    fn memory_cost(&self) -> usize {
        let spilled = self.by_name.iter().filter(|it| it.spilled());
        let entries = self.in_order.iter();
        self.in_order.bytes_on_heap()
            + self.by_name.allocation_size()
            + spilled.map(SmallVec::capacity).sum::<usize>() * size_of::<Recorded>()
            + entries.map(|(_, it)| it.memory_cost()).sum::<usize>()
    }
}

/// Of two that start at the same time, the one of `first` comes first.
fn merge<'b>(first: Entries<'b>, second: Entries<'b>) -> Entries<'b> {
    if second.is_empty() {
        return first;
    }
    let mut merged = Vec::with_capacity(first.len() + second.len());
    let mut second = second.into_iter().peekable();
    for entry in first {
        let is_earlier = |it: &&Rc<PerformanceEntry>| it.chronological() < entry.chronological();
        merged.extend(core::iter::from_fn(|| second.next_if(is_earlier)));
        merged.push(entry);
    }
    merged.extend(second);
    merged
}

/// https://w3c.github.io/resource-timing/#sec-extensions-performance-interface
struct Resources {
    buffer: RefCell<Buffer>,
    limit: Cell<u32>,
    /// What waits for room in `buffer`.
    secondary: RefCell<VecDeque<Rc<PerformanceEntry>>>,
    is_event_pending: Cell<bool>,
}

impl Default for Resources {
    fn default() -> Self {
        Self {
            buffer: RefCell::default(),
            limit: Cell::new(250),
            secondary: RefCell::default(),
            is_event_pending: Cell::new(false),
        }
    }
}

impl Resources {
    fn has_room(&self) -> bool {
        self.buffer.borrow().in_order.len() < self.limit.get() as usize
    }
}

struct Registered {
    observer: Rc<PerformanceObserver>,
    object: Slot,
}

#[derive(Default)]
pub struct Performance {
    marks: RefCell<Buffer>,
    measures: RefCell<Buffer>,
    resources: Resources,
    observers: RefCell<Ordered<Registered, 0>>,
    next_observer_id: Cell<u64>,
    is_delivery_queued: Cell<bool>,
}

pub(super) type Object<'a> = JsWrapper<'a, Performance>;
type Completion = core::result::Result<(), Stopped>;

#[cold]
fn no_such_mark<'a>(cx: &mut JsScope<'a>, name: Name<'a>) -> JsResult<Error<'a>> {
    let global = cx.global();
    let mut message = StringBuilder::init();
    message.append_latin1(b"No mark named '");
    message.append_string(&bun_core::String::from_wtf(name.to_atom()));
    message.append_latin1(b"' exists");
    let message = message.to_string(global)?.to_bun_string(global)?;
    let error = error_instance(&message, global, ErrorKind::SyntaxError);
    Ok(Error::from_value(JsLocal::new(&cx.heap, error)))
}

/// `performance.nodeTiming` has it, or -1.
#[cold]
fn milestone_time(name: Name<'_>) -> Option<f64> {
    let name = bun_core::String::from_wtf(name.to_atom());
    let (milestone, _) = [
        (Milestone::NodeStart, "nodeStart"),
        (Milestone::V8Start, "v8Start"),
        (Milestone::Environment, "environment"),
        (Milestone::BootstrapComplete, "bootstrapComplete"),
        (Milestone::LoopStart, "loopStart"),
        (Milestone::LoopExit, "loopExit"),
    ]
    .into_iter()
    .find(|it| name.eq_ascii(it.1.as_bytes()))?;
    Some(
        VirtualMachine::get()
            .node_timing
            .milestone(milestone as u32),
    )
}

#[inline(never)]
fn wants_resources(global: &JSGlobalObject) -> bool {
    removable_definition!(PerformanceTimeline, wants_resources);
    let heap = JsHeap::from_global(global);
    Performance::of(heap).is_some_and(|this| {
        let (performance, target) = (this.payload_guard(), this.base().payload_guard());
        performance.resources.has_room()
            || !performance.observers.borrow().is_empty()
            || target.has_listeners(heap, EventName::ResourceTimingBufferFull)
    })
}

#[inline(never)]
fn add_fetch_times(global: &JSGlobalObject, url: &[u8], times: &FetchTimes) {
    removable_definition!(PerformanceTimeline, add_fetch_times);
    JsScope::of(global, |cx| {
        let url = (cx.heap.create_utf8_string(url))
            .map_err(|error| error.into_js_error(cx.global()))
            .and_then(|it| it.as_value().to_atom_string(cx));
        match (url, Performance::of(cx.heap.default_realm())) {
            (Ok(url), Some(this)) => {
                this.payload_guard()
                    .add_resource(this, &cx.heap, times.to_entry(url))
            }
            (Ok(_), None) => {}
            (Err(_), _) => drop(cx.global().clear_exception_except_termination()),
        }
    });
}

fn unless_negative<'a>(heap: &JsHeap<'a>, time: f64) -> Result<'a, f64> {
    if time < 0.0 {
        return Err(type_error(heap));
    }
    Ok(time)
}

impl Performance {
    pub(super) fn of<'a>(heap: &JsHeap<'a>) -> Option<Object<'a>> {
        heap.performance_object().as_wrapper()
    }

    pub(super) fn with_entries<R>(
        &self,
        kind: Option<EntryType>,
        name: Option<Name<'_>>,
        f: impl FnOnce(Entries<'_>) -> R,
    ) -> R {
        let (marks, measures) = (self.marks.borrow(), self.measures.borrow());
        let resources = self.resources.buffer.borrow();
        f(match kind {
            None => {
                let user_entries = merge(marks.entries(name), measures.entries(name));
                merge(user_entries, resources.entries(name))
            }
            Some(EntryType::Mark) => marks.entries(name),
            Some(EntryType::Measure) => measures.entries(name),
            Some(EntryType::Resource) => resources.entries(name),
            Some(EntryType::Navigation) => Vec::new(),
        })
    }

    fn list<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
        kind: Option<Name<'a>>,
        name: Option<Name<'a>>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        let realm = this.realm(heap);
        let kind = match kind.map(|it| EntryType::parse(heap, it)) {
            Some(None) => return PerformanceEntry::create_array(realm, []),
            kind => kind.flatten(),
        };
        self.with_entries(kind, name, |it| PerformanceEntry::create_array(realm, it))
    }

    fn record<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
        buffer: &RefCell<Buffer>,
        entry: Rc<PerformanceEntry>,
        name: Name<'a>,
    ) -> entry::Object<'a> {
        buffer.borrow_mut().add(Rc::clone(&entry));
        self.queue_for_observers(this, heap, &entry);
        PerformanceEntry::create_first_object(entry, this.realm(heap), name)
    }

    #[inline]
    fn queue_for_observers(
        &self,
        this: Object<'_>,
        heap: &JsHeap<'_>,
        entry: &Rc<PerformanceEntry>,
    ) {
        let mut is_observed = false;
        for (_, it) in self.observers.borrow().iter() {
            is_observed |= it.observer.queue_if_observed(heap, entry);
        }
        if is_observed && !self.is_delivery_queued.replace(true) {
            PerformanceTask::queue(this, Self::deliver);
        }
    }

    fn time_of<'a>(&self, cx: &mut JsScope<'a>, mark: MarkOrTime<'a>) -> Result<'a, f64> {
        let name = match mark {
            MarkOrTime::Time(time) => return unless_negative(&cx.heap, time),
            MarkOrTime::Mark(name) => name,
        };
        let time = (self.marks.borrow().named(name).last()).map(|it| it.entry.get_start_time());
        match time.or_else(|| milestone_time(name)) {
            Some(time) => Ok(time),
            None => Err(no_such_mark(cx, name)?),
        }
    }

    // ── resource timing ──

    /// https://w3c.github.io/resource-timing/#dfn-add-a-performanceresourcetiming-entry
    fn add_resource(&self, this: Object<'_>, heap: &JsHeap<'_>, entry: Rc<PerformanceEntry>) {
        self.queue_for_observers(this, heap, &entry);
        let resources = &self.resources;
        if resources.has_room() && !resources.is_event_pending.get() {
            return resources.buffer.borrow_mut().add(entry);
        }
        if !resources.is_event_pending.replace(true) {
            PerformanceTask::queue(this, Self::fire_buffer_full);
        }
        resources.secondary.borrow_mut().push_back(entry);
    }

    /// https://w3c.github.io/resource-timing/#dfn-fire-a-buffer-full-event
    fn fire_buffer_full<'a>(this: Object<'a>, cx: &mut JsScope<'a>) -> Completion {
        let performance = this.payload_guard();
        let resources = &performance.resources;
        let waiting = || resources.secondary.borrow().len();
        let mut result = Ok(());
        while result.is_ok() && waiting() > 0 {
            let before = waiting();
            if !resources.has_room() {
                let event =
                    Event::create(this.realm(&cx.heap), EventName::ResourceTimingBufferFull);
                result = EventTarget::dispatch(this.base(), cx, event);
            }
            while resources.has_room()
                && let Some(entry) = resources.secondary.borrow_mut().pop_front()
            {
                resources.buffer.borrow_mut().add(entry);
            }
            if before <= waiting() {
                break;
            }
        }
        resources.secondary.take();
        resources.is_event_pending.set(false);
        result
    }

    /// `false` if an entry would be dropped with nobody having seen it.
    pub fn wants_fetch_times(global: &JSGlobalObject) -> bool {
        call_removable!(PerformanceTimeline, ReturnDefault, wants_resources, global)
    }

    /// Runs no script.
    pub fn add_fetch_times(global: &JSGlobalObject, url: &[u8], times: &FetchTimes) {
        call_removable!(
            PerformanceTimeline,
            ReturnDefault,
            add_fetch_times,
            global,
            url,
            times
        )
    }

    // ── observers ──

    /// It keeps `object` until it is handed the result back.
    pub(super) fn register<'a>(
        this: Object<'a>,
        heap: &JsHeap<'a>,
        object: observer::Object<'a>,
    ) -> Result<'a, u64> {
        let registered = Registered {
            observer: object.payload_guard().share(),
            object: EventTarget::keep(this.base(), heap, object.as_value())?,
        };
        let performance = this.payload_guard();
        let id = performance.next_observer_id.get();
        performance.next_observer_id.set(id + 1);
        performance.observers.borrow_mut().push(id, registered);
        Ok(id)
    }

    pub(super) fn unregister<'a>(this: Object<'a>, heap: &JsHeap<'a>, id: u64) {
        let removed = this.payload_guard().observers.borrow_mut().remove(id);
        if let Some(removed) = removed {
            EventTarget::release(this.base(), heap, removed.object);
        }
    }

    fn deliver<'a>(this: Object<'a>, cx: &mut JsScope<'a>) -> Completion {
        let performance = this.payload_guard();
        performance.is_delivery_queued.set(false);
        MarkedList::scope(|observers| {
            for (_, it) in performance.observers.borrow().iter() {
                if let Some(object) = EventTarget::kept(this.base(), &cx.heap, it.object) {
                    observers.push(object);
                }
            }
            (0..)
                .map_while(|index| observers.get(index)?.as_wrapper())
                .try_for_each(|it: observer::Object<'a>| {
                    let stores = PerformanceObserver::take_stores(it, &cx.heap);
                    cx.with_async_context(stores, |cx| PerformanceObserver::deliver(it, cx))
                })
        })
    }

    // ── bindings ──

    pub(crate) fn create_for_realm<'a>(heap: &JsHeap<'a>) -> Object<'a> {
        js::create(heap, EventTarget::in_realm(heap), Self::default())
    }

    pub(crate) fn marks_and_measures<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let (marks, measures) = (self.marks.borrow(), self.measures.borrow());
        let entries = merge(marks.entries(None), measures.entries(None));
        Ok(PerformanceEntry::create_array(this.realm(heap), entries)?.as_value())
    }

    pub(crate) fn observers<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let observers = self.observers.borrow();
        let objects = (observers.iter())
            .filter_map(|(_, it)| EventTarget::kept(this.base(), heap, it.object));
        Ok(heap.create_array(objects, to_js::any)?.as_value())
    }

    pub(crate) fn memory_cost(&self) -> usize {
        [&self.marks, &self.measures, &self.resources.buffer]
            .into_iter()
            .map(|it| it.borrow().memory_cost())
            .sum()
    }

    #[inline]
    pub(crate) fn now() -> f64 {
        read_origin_timer(VirtualMachine::get()) as f64 / 1_000_000.0
    }

    pub(crate) fn get_time_origin(&self) -> f64 {
        read_origin_timer_start(VirtualMachine::get())
    }

    pub(crate) fn get_timing<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> JsWrapper<'a, PerformanceTiming> {
        js::timing(this, heap).unwrap_or_else(|| {
            let timing = PerformanceTiming.into_js(this.realm(heap));
            js::set_timing(this, heap, timing);
            timing
        })
    }

    pub(crate) fn get_onresourcetimingbufferfull<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let name = EventName::ResourceTimingBufferFull;
        Ok(EventTarget::event_handler(this.base(), heap, name))
    }

    pub(crate) fn set_onresourcetimingbufferfull<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
        value: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let name = EventName::ResourceTimingBufferFull;
        EventTarget::set_event_handler(this.base(), heap, name, value)
    }

    pub(crate) fn to_json<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        PerformanceJSON {
            time_origin: self.get_time_origin(),
            timing: self.get_timing(this, heap),
        }
        .into_js(heap)
    }

    pub(crate) fn get_entries<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        self.list(this, heap, None, None)
    }

    pub(crate) fn get_entries_by_type<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
        kind: Name<'a>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        self.list(this, heap, Some(kind), None)
    }

    pub(crate) fn get_entries_by_name<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
        name: Name<'a>,
        kind: Option<Name<'a>>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        self.list(this, heap, kind, Some(name))
    }

    pub(crate) fn clear_resource_timings(&self) {
        Buffer::clear(&self.resources.buffer, None);
    }

    pub(crate) fn set_resource_timing_buffer_size<'a>(
        &self,
        cx: &mut JsScope<'a>,
        size: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let size = size.to_js();
        if size.is_symbol() || size.is_big_int() {
            let kind = if size.is_symbol() { "Symbol" } else { "BigInt" };
            return Err(cx.heap.error_with_code(
                ErrorCode::INVALID_ARG_TYPE,
                format_args!("maxSize is a {kind} and cannot be converted to a number."),
            ));
        }
        // ToUint32. The cast makes 0 of NaN.
        let size = size.to_number(cx.global())?.trunc();
        (self.resources.limit).set(size.rem_euclid(4_294_967_296.0) as u32);
        Ok(())
    }

    pub(crate) fn mark_resource_timing<'a>(
        _: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        timing: JsLocal<'a>,
        url: Name<'a>,
        initiator_type: JsLocal<'a>,
        _global_scope: JsLocal<'a>,
        cache_mode: JsLocal<'a>,
        body: JsLocal<'a>,
        status: JsLocal<'a>,
        delivery_type: JsLocal<'a>,
    ) -> Result<'a, entry::Object<'a>> {
        let marked = MarkResourceTimingArgs {
            timing,
            url,
            initiator_type,
            cache_mode,
            body,
            status,
            delivery_type,
        };
        let entry = marked.to_entry(cx)?;
        let realm = cx.heap.default_realm();
        if let Some(this) = Self::of(realm) {
            this.payload_guard()
                .add_resource(this, &cx.heap, Rc::clone(&entry));
        }
        Ok(PerformanceEntry::create_first_object(entry, realm, url))
    }

    pub(crate) fn mark<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        name: Name<'a>,
        options: &PerformanceMarkOptions<'a>,
    ) -> Result<'a, entry::Object<'a>> {
        let entry = PerformanceEntry::new_mark(cx, name, options)?;
        Ok(self.record(this, &cx.heap, &self.marks, entry, name))
    }

    pub(crate) fn clear_marks(&self, name: Option<Name<'_>>) {
        Buffer::clear(&self.marks, name);
    }

    pub(crate) fn measure<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        name: Name<'a>,
        start_or_options: StartOrMeasureOptions<'a>,
        end_mark: Option<Name<'a>>,
    ) -> Result<'a, entry::Object<'a>> {
        let end_mark = end_mark.map(MarkOrTime::Mark);
        let options = match start_or_options {
            StartOrMeasureOptions::Neither => PerformanceMeasureOptions {
                end: end_mark,
                ..Default::default()
            },
            StartOrMeasureOptions::Mark(start) => PerformanceMeasureOptions {
                start: Some(MarkOrTime::Mark(start)),
                end: end_mark,
                ..Default::default()
            },
            // As in Node, `detail` and `duration` do not rule out `endMark`.
            StartOrMeasureOptions::Options(it) if it.start.is_none() && it.end.is_none() => {
                PerformanceMeasureOptions {
                    end: end_mark,
                    duration: None,
                    ..it
                }
            }
            StartOrMeasureOptions::Options(it) => {
                let has_all = it.start.is_some() && it.duration.is_some() && it.end.is_some();
                if end_mark.is_some() || has_all {
                    return Err(type_error(&cx.heap));
                }
                it
            }
        };
        let end = match (options.start, options.duration, options.end) {
            (_, _, Some(end)) => self.time_of(cx, end)?,
            (Some(start), Some(duration), None) => {
                self.time_of(cx, start)? + unless_negative(&cx.heap, duration)?
            }
            _ => Self::now(),
        };
        let start = match (options.start, options.duration) {
            (Some(start), _) => self.time_of(cx, start)?,
            (None, Some(duration)) => end - unless_negative(&cx.heap, duration)?,
            (None, None) => 0.0,
        };
        let entry = PerformanceEntry::new_measure(cx, name, start, end, options.detail)?;
        Ok(self.record(this, &cx.heap, &self.measures, entry, name))
    }

    pub(crate) fn clear_measures(&self, name: Option<Name<'_>>) {
        Buffer::clear(&self.measures, name);
    }
}

type Steps = for<'a> fn(Object<'a>, &mut JsScope<'a>) -> Completion;

/// Calls the observers for which there are entries, or the listeners for a buffer that is full.
pub struct PerformanceTask(StrongWrapper<Performance>, Steps);

impl BoxedTask for PerformanceTask {
    const TAG: TaskTag = task_tag::PerformanceObservers;
    fn release_unrun(self: Box<Self>) {}
    /// Script is called in its own context.
    fn context(&self) -> ContextId {
        ContextId::NONE
    }
}

impl PerformanceTask {
    fn queue(performance: Object<'_>, steps: Steps) {
        let vm = VirtualMachine::get();
        let task = Self(StrongWrapper::new(performance, vm.global()), steps);
        (vm.event_loop()).enqueue_task(Task::from_boxed(Box::new(task)));
    }

    pub fn run(self, global: &JSGlobalObject) -> JsResult<()> {
        JsScope::of(self.0.global(), |cx| {
            let this = JsLocal::new(&cx.heap, self.0.to_js()).as_wrapper();
            this.map_or(Ok(()), |this| self.1(this, cx))
        })
        .map_err(|stopped| stopped.throw(global))
    }
}

/// https://w3c.github.io/navigation-timing/#the-performancetiming-interface, where no page is loaded.
pub struct PerformanceTiming;

impl PerformanceTiming {
    pub(crate) fn get_moment(&self) -> u32 {
        0
    }

    pub(crate) fn to_json<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a>> {
        PerformanceTimingJSON {
            navigation_start: 0,
            unload_event_start: 0,
            unload_event_end: 0,
            redirect_start: 0,
            redirect_end: 0,
            fetch_start: 0,
            domain_lookup_start: 0,
            domain_lookup_end: 0,
            connect_start: 0,
            connect_end: 0,
            secure_connection_start: 0,
            request_start: 0,
            response_start: 0,
            response_end: 0,
            dom_loading: 0,
            dom_interactive: 0,
            dom_content_loaded_event_start: 0,
            dom_content_loaded_event_end: 0,
            dom_complete: 0,
            load_event_start: 0,
            load_event_end: 0,
        }
        .into_js(heap)
    }
}
