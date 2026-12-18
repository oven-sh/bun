//! https://w3c.github.io/hr-time/#the-performance-attribute, https://w3c.github.io/user-timing/

use core::cell::{Cell, RefCell};
use std::rc::Rc;

use bun_collections::hashbrown::HashTable;
use bun_collections::smallvec::{SmallVec, smallvec};
use bun_event_loop::{BoxedTask, ContextId, Task, TaskTag, task_tag};
use bun_sort::SortByNumber as _;

use super::event_target::{EventTarget, Slot};
use super::ordered::Ordered;
use super::performance_entry::{self as entry, Name, PerformanceEntry};
use super::performance_observer::{self as observer, PerformanceObserver};
use super::transfer_list::type_error;
use crate::bindgen::{
    Error, JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result, StrongWrapper,
};
use crate::bun_string_jsc::{ErrorKind, error_instance};
use crate::generated_bindgen::event::EventName;
use crate::generated_bindgen::performance::{
    MarkOrTime, PerformanceEntryType as EntryType, PerformanceJSON, PerformanceMarkOptions,
    PerformanceMeasureOptions, PerformanceTimingJSON, StartOrMeasureOptions, js_Performance as js,
};
use crate::virtual_machine::VirtualMachine;
use crate::virtual_machine_exports::{read_origin_timer, read_origin_timer_start};
use crate::{JSArray, JSGlobalObject, JsResult, MarkedList, Stopped, StringBuilder};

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

/// A mark comes before a measure that starts at the same time.
fn merge<'b>(marks: Entries<'b>, measures: Entries<'b>) -> Entries<'b> {
    if measures.is_empty() {
        return marks;
    }
    let mut merged = Vec::with_capacity(marks.len() + measures.len());
    let mut measures = measures.into_iter().peekable();
    for mark in marks {
        let is_earlier = |it: &&Rc<PerformanceEntry>| it.chronological() < mark.chronological();
        merged.extend(core::iter::from_fn(|| measures.next_if(is_earlier)));
        merged.push(mark);
    }
    merged.extend(measures);
    merged
}

struct Registered {
    observer: Rc<PerformanceObserver>,
    object: Slot,
}

#[derive(Default)]
pub struct Performance {
    marks: RefCell<Buffer>,
    measures: RefCell<Buffer>,
    observers: RefCell<Ordered<Registered, 0>>,
    next_observer_id: Cell<u64>,
    is_delivery_queued: Cell<bool>,
}

pub(super) type Object<'a> = JsWrapper<'a, Performance>;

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

fn unless_negative<'a>(heap: &JsHeap<'a>, time: f64) -> Result<'a, f64> {
    if time < 0.0 {
        return Err(type_error(heap));
    }
    Ok(time)
}

impl Performance {
    pub(super) fn of<'a>(heap: &JsHeap<'a>) -> Option<Object<'a>> {
        // Not `or_stand_in()`: its methods use a stand-in even on the Thread that has created it.
        let performance = crate::js_threads::as_receiver(heap.performance_object().to_js());
        JsLocal::new(heap, performance).as_wrapper()
    }

    pub(super) fn with_entries<R>(
        &self,
        kind: Option<EntryType>,
        name: Option<Name<'_>>,
        f: impl FnOnce(Entries<'_>) -> R,
    ) -> R {
        let (marks, measures) = (self.marks.borrow(), self.measures.borrow());
        f(match kind {
            None => merge(marks.entries(name), measures.entries(name)),
            Some(EntryType::Mark) => marks.entries(name),
            Some(EntryType::Measure) => measures.entries(name),
            Some(EntryType::Resource | EntryType::Navigation) => Vec::new(),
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
        let mut is_observed = false;
        for (_, it) in self.observers.borrow().iter() {
            is_observed |= it.observer.queue_if_observed(heap, &entry);
        }
        if is_observed && !self.is_delivery_queued.replace(true) {
            let vm = VirtualMachine::get();
            let task = PerformanceTask(StrongWrapper::new(this, vm.global()));
            vm.event_loop()
                .enqueue_task(Task::from_boxed(Box::new(task)));
        }
        PerformanceEntry::create_first_object(entry, this.realm(heap), name)
    }

    fn time_of<'a>(&self, cx: &mut JsScope<'a>, mark: MarkOrTime<'a>) -> Result<'a, f64> {
        let name = match mark {
            MarkOrTime::Time(time) => return unless_negative(&cx.heap, time),
            MarkOrTime::Mark(name) => name,
        };
        let time = (self.marks.borrow().named(name).last()).map(|it| it.entry.get_start_time());
        match time {
            Some(time) => Ok(time),
            None => Err(no_such_mark(cx, name)?),
        }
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

    fn deliver<'a>(this: Object<'a>, cx: &mut JsScope<'a>) -> core::result::Result<(), Stopped> {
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

    pub(crate) fn memory_cost(&self) -> usize {
        self.marks.borrow().memory_cost() + self.measures.borrow().memory_cost()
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

    pub(crate) fn clear_resource_timings(&self) {}

    pub(crate) fn set_resource_timing_buffer_size(&self, _: u32) {}

    pub(crate) fn mark_resource_timing(&self) {}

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

/// Calls the observers for which there are entries.
pub struct PerformanceTask(StrongWrapper<Performance>);

impl BoxedTask for PerformanceTask {
    const TAG: TaskTag = task_tag::PerformanceObservers;
    fn release_unrun(self: Box<Self>) {}
    /// An observer is called in its own context.
    fn context(&self) -> ContextId {
        ContextId::NONE
    }
}

impl PerformanceTask {
    pub fn run(self, global: &JSGlobalObject) -> JsResult<()> {
        JsScope::of(self.0.global(), |cx| {
            let this = JsLocal::new(&cx.heap, self.0.to_js()).as_wrapper();
            this.map_or(Ok(()), |this| Performance::deliver(this, cx))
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
